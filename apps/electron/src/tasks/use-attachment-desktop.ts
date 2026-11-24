import { type RefObject, useLayoutEffect, useState } from "react";
import {
  type DesktopShellActionResult,
  type DesktopShellBridge,
  wideWindowWidth,
} from "../../desktop/bridge.ts";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { attachmentInteraction } from "./attachment-interactions.ts";
import type { TaskAttachment } from "./attachment-state.ts";

export type AttachmentDesktopRowState = {
  readonly busyAction?: "open" | "reveal";
  readonly error?: string;
  readonly missing: boolean;
  readonly canOpen: boolean;
  readonly canReveal: boolean;
  readonly onOpen: (event: Event | undefined) => void;
  readonly onReveal: (event: Event | undefined) => void;
};

export function attachmentMarkedMissing(attachment: TaskAttachment): boolean {
  if (attachment.kind === "link") return false;
  return (attachment as { readonly exists?: boolean }).exists === false;
}

function hasWhitespaceOrControl(value: string): boolean {
  if (/\s/u.test(value)) return true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function canOpenAttachmentLink(url: string): boolean {
  if (url.length === 0 || url.length > 4096 || hasWhitespaceOrControl(url))
    return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      Boolean(parsed.hostname) &&
      parsed.username === "" &&
      parsed.password === ""
    );
  } catch {
    return false;
  }
}

export function canOpenAttachment(
  attachment: TaskAttachment,
  desktop: DesktopShellBridge | undefined,
  missing = false,
): boolean {
  if (!desktop?.openAttachment) return false;
  if (attachment.kind === "link") {
    return canOpenAttachmentLink(attachment.url);
  }
  return !missing && !attachmentMarkedMissing(attachment);
}

export function canRevealAttachment(
  attachment: TaskAttachment,
  desktop: DesktopShellBridge | undefined,
  missing = false,
): boolean {
  if (!desktop?.revealAttachment) return false;
  if (attachment.kind === "link") return false;
  return !missing && !attachmentMarkedMissing(attachment);
}

type PendingReceipt = {
  readonly interaction: ShellInteraction;
  readonly outcome: "completed" | "failed";
};

export function createAttachmentDesktopController({
  getDesktop,
  getProfiler,
  compactNow,
  onStateChange,
}: {
  readonly getDesktop: () => DesktopShellBridge | undefined;
  readonly getProfiler: () => ShellProfiler | undefined;
  readonly compactNow: () => boolean;
  readonly onStateChange: () => void;
}) {
  let generation = 0;
  let disposed = false;
  let busyByAttachment = new Map<string, "open" | "reveal">();
  let errorByAttachment = new Map<string, string>();
  let missingByAttachment = new Set<string>();
  const inFlight = new Map<
    string,
    { readonly takeInteraction: () => ShellInteraction | undefined }
  >();
  const pendingReceipts: PendingReceipt[] = [];

  function supersedeAll() {
    for (const entry of inFlight.values()) {
      entry.takeInteraction()?.end("superseded");
    }
    inFlight.clear();
  }

  function supersedeOne(attachmentId: string) {
    const entry = inFlight.get(attachmentId);
    if (!entry) return;
    inFlight.delete(attachmentId);
    entry.takeInteraction()?.end("superseded");
  }

  function supersedePendingReceipts() {
    const stale = pendingReceipts.splice(0);
    for (const receipt of stale) {
      receipt.interaction.end("superseded");
    }
  }

  async function run(
    action: "open" | "reveal",
    attachment: TaskAttachment,
    event: Event | undefined,
  ) {
    const desktop = getDesktop();
    if (disposed || !desktop) return;
    if (
      action === "open" &&
      !canOpenAttachment(
        attachment,
        desktop,
        missingByAttachment.has(attachment.id),
      )
    )
      return;
    if (
      action === "reveal" &&
      !canRevealAttachment(
        attachment,
        desktop,
        missingByAttachment.has(attachment.id),
      )
    )
      return;

    supersedeOne(attachment.id);
    const currentGeneration = generation;
    const category =
      action === "open"
        ? attachmentInteraction.openAttachment
        : attachmentInteraction.revealAttachment;
    let activeInteraction = getProfiler()?.startInteraction(category, {
      input_kind: inputKind(event),
      mode: compactNow() ? "compact" : "full",
    });
    const takeInteraction = () => {
      const current = activeInteraction;
      activeInteraction = undefined;
      return current;
    };
    const entry = { takeInteraction };
    inFlight.set(attachment.id, entry);

    const nextBusy = new Map(busyByAttachment);
    nextBusy.set(attachment.id, action);
    busyByAttachment = nextBusy;
    const nextErrors = new Map(errorByAttachment);
    nextErrors.delete(attachment.id);
    errorByAttachment = nextErrors;
    onStateChange();

    let result: DesktopShellActionResult;
    try {
      if (action === "open") {
        result =
          attachment.kind === "link"
            ? await desktop.openAttachment({
                kind: "link",
                url: attachment.url,
              })
            : await desktop.openAttachment({
                kind: attachment.kind,
                path: attachment.path,
              });
      } else {
        if (attachment.kind === "link") {
          result = {
            ok: false,
            code: "invalid_path",
            message: "Links cannot be revealed in Finder.",
          };
        } else {
          result = await desktop.revealAttachment({
            kind: attachment.kind,
            path: attachment.path,
          });
        }
      }
    } catch {
      result = {
        ok: false,
        code: "failed",
        message:
          action === "open"
            ? "Could not open Attachment."
            : "Could not reveal Attachment in Finder.",
      };
    }

    if (
      disposed ||
      currentGeneration !== generation ||
      inFlight.get(attachment.id) !== entry
    ) {
      takeInteraction()?.end("superseded");
      return;
    }
    inFlight.delete(attachment.id);

    const updatedBusy = new Map(busyByAttachment);
    updatedBusy.delete(attachment.id);
    busyByAttachment = updatedBusy;

    const updatedErrors = new Map(errorByAttachment);
    const updatedMissing = new Set(missingByAttachment);
    if (result.ok) {
      updatedErrors.delete(attachment.id);
      updatedMissing.delete(attachment.id);
    } else {
      updatedErrors.set(attachment.id, result.message);
      if (result.code === "not_found" && attachment.kind !== "link") {
        updatedMissing.add(attachment.id);
      }
    }
    errorByAttachment = updatedErrors;
    missingByAttachment = updatedMissing;

    const taken = takeInteraction();
    if (taken) {
      pendingReceipts.push({
        interaction: taken,
        outcome: result.ok ? "completed" : "failed",
      });
    }
    onStateChange();
  }

  function flushLayout(measureLayout: () => void) {
    if (pendingReceipts.length === 0) return;
    const ready = pendingReceipts.splice(0);
    measureLayout();
    for (const receipt of ready) {
      commitLayout(receipt.interaction, receipt.outcome);
    }
  }

  function resetScope() {
    generation += 1;
    supersedeAll();
    supersedePendingReceipts();
    busyByAttachment = new Map();
    errorByAttachment = new Map();
    missingByAttachment = new Set();
  }

  function activate() {
    disposed = false;
  }

  function dispose() {
    disposed = true;
    generation += 1;
    busyByAttachment = new Map();
    supersedeAll();
    supersedePendingReceipts();
  }

  function rowProps(attachment: TaskAttachment): AttachmentDesktopRowState {
    const desktop = getDesktop();
    const missing =
      attachmentMarkedMissing(attachment) ||
      missingByAttachment.has(attachment.id);
    return {
      busyAction: busyByAttachment.get(attachment.id),
      error: errorByAttachment.get(attachment.id),
      missing,
      canOpen: canOpenAttachment(attachment, desktop, missing),
      canReveal: canRevealAttachment(attachment, desktop, missing),
      onOpen: (event) => {
        void run("open", attachment, event);
      },
      onReveal: (event) => {
        void run("reveal", attachment, event);
      },
    };
  }

  return {
    activate,
    open: (attachment: TaskAttachment, event: Event | undefined) =>
      run("open", attachment, event),
    reveal: (attachment: TaskAttachment, event: Event | undefined) =>
      run("reveal", attachment, event),
    rowProps,
    flushLayout,
    resetScope,
    dispose,
  };
}

export function useAttachmentDesktop({
  desktop,
  profiler,
  scopeKey,
  surfaceRef,
}: {
  readonly desktop: DesktopShellBridge | undefined;
  readonly profiler: ShellProfiler | undefined;
  readonly scopeKey: string;
  readonly surfaceRef: RefObject<HTMLElement | null>;
}) {
  const [, setVersion] = useState(0);
  const [refs] = useState(() => ({
    desktop,
    profiler,
    scopeKey,
  }));
  refs.desktop = desktop;
  refs.profiler = profiler;

  const [controller] = useState(() =>
    createAttachmentDesktopController({
      getDesktop: () => refs.desktop,
      getProfiler: () => refs.profiler,
      compactNow: () => matchMedia(`(width < ${wideWindowWidth}px)`).matches,
      onStateChange: () => setVersion((n) => n + 1),
    }),
  );

  useLayoutEffect(() => {
    if (refs.scopeKey === scopeKey) return;
    refs.scopeKey = scopeKey;
    controller.resetScope();
    setVersion((n) => n + 1);
  }, [controller, refs, scopeKey]);

  useLayoutEffect(() => {
    controller.flushLayout(() => {
      surfaceRef.current?.getBoundingClientRect();
    });
  });

  useLayoutEffect(() => {
    controller.activate();
    return () => controller.dispose();
  }, [controller]);

  return controller;
}
