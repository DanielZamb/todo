import { type RefObject, useLayoutEffect, useState } from "react";
import {
  type DesktopShellActionResult,
  type DesktopShellBridge,
  wideWindowWidth,
} from "../../desktop/bridge.ts";
import { fileBrowser } from "../platform-words.ts";
import type { SnapshotManifest } from "../session/session-snapshots.ts";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import { snapshotInteraction } from "./snapshot-interactions.ts";

export type SnapshotRevealProps = {
  readonly canReveal: boolean;
  readonly revealingId?: string;
  readonly onReveal: (
    manifest: SnapshotManifest,
    event: Event | undefined,
  ) => void;
};

type PendingRevealReceipt = {
  readonly interaction: ShellInteraction;
  readonly outcome: "completed" | "failed";
};

export function createSnapshotRevealController({
  getDesktop,
  getProfiler,
  getCompact,
  onStateChange,
}: {
  readonly getDesktop: () => DesktopShellBridge | undefined;
  readonly getProfiler: () => ShellProfiler | undefined;
  readonly getCompact: () => boolean;
  readonly onStateChange: () => void;
}) {
  let generation = 0;
  let disposed = false;
  let revealingId: string | undefined;
  let revealError: string | undefined;
  let inFlight:
    | { readonly takeInteraction: () => ShellInteraction | undefined }
    | undefined;
  let pendingReceipt: PendingRevealReceipt | undefined;

  function supersedeInFlight() {
    const current = inFlight;
    inFlight = undefined;
    current?.takeInteraction()?.end("superseded");
  }

  function supersedePendingReceipt() {
    const stale = pendingReceipt;
    pendingReceipt = undefined;
    stale?.interaction.end("superseded");
  }

  async function reveal(manifest: SnapshotManifest, event: Event | undefined) {
    const desktop = getDesktop();
    if (disposed || !desktop?.revealSnapshot) return;

    supersedeInFlight();
    generation += 1;
    const myGeneration = generation;
    let activeInteraction = getProfiler()?.startInteraction(
      snapshotInteraction.revealSnapshot,
      {
        input_kind: inputKind(event),
        mode: getCompact() ? "compact" : "full",
      },
    );
    const takeInteraction = () => {
      const current = activeInteraction;
      activeInteraction = undefined;
      return current;
    };
    const entry = { takeInteraction };
    inFlight = entry;
    revealingId = manifest.id;
    revealError = undefined;
    onStateChange();

    let result: DesktopShellActionResult;
    try {
      result = await desktop.revealSnapshot({
        id: manifest.id,
        path: manifest.path,
      });
    } catch {
      result = {
        ok: false,
        code: "failed",
        message: `Could not reveal Snapshot in ${fileBrowser}.`,
      };
    }

    if (disposed || myGeneration !== generation || inFlight !== entry) {
      takeInteraction()?.end("superseded");
      return;
    }

    inFlight = undefined;
    revealingId = undefined;
    revealError = result.ok ? undefined : result.message;
    const taken = takeInteraction();
    if (taken) {
      pendingReceipt = {
        interaction: taken,
        outcome: result.ok ? "completed" : "failed",
      };
    }
    onStateChange();
  }

  function flushLayout(measureLayout: () => void) {
    const receipt = pendingReceipt;
    if (!receipt) return;
    pendingReceipt = undefined;
    measureLayout();
    commitLayout(receipt.interaction, receipt.outcome);
  }

  function resetScope() {
    generation += 1;
    supersedeInFlight();
    supersedePendingReceipt();
    revealingId = undefined;
    revealError = undefined;
  }

  function activate() {
    disposed = false;
  }

  function dispose() {
    disposed = true;
    generation += 1;
    revealingId = undefined;
    supersedeInFlight();
    supersedePendingReceipt();
  }

  function props(): SnapshotRevealProps {
    return {
      canReveal: Boolean(getDesktop()?.revealSnapshot),
      revealingId,
      onReveal: (manifest, event) => {
        void reveal(manifest, event);
      },
    };
  }

  return {
    activate,
    reveal,
    props,
    get error() {
      return revealError;
    },
    get revealingId() {
      return revealingId;
    },
    flushLayout,
    resetScope,
    dispose,
  };
}

export function useSnapshotReveal({
  desktop,
  profiler,
  compact,
  generation,
  surfaceRef,
}: {
  readonly desktop: DesktopShellBridge | undefined;
  readonly profiler: ShellProfiler | undefined;
  readonly compact: boolean;
  readonly generation: string | undefined;
  readonly surfaceRef: RefObject<HTMLElement | null>;
}) {
  const [, setVersion] = useState(0);
  const [refs] = useState(() => ({
    desktop,
    profiler,
    compact,
    generation,
  }));
  refs.desktop = desktop;
  refs.profiler = profiler;
  refs.compact = compact;

  const [controller] = useState(() =>
    createSnapshotRevealController({
      getDesktop: () => refs.desktop,
      getProfiler: () => refs.profiler,
      getCompact: () =>
        refs.compact || matchMedia(`(width < ${wideWindowWidth}px)`).matches,
      onStateChange: () => setVersion((n) => n + 1),
    }),
  );

  useLayoutEffect(() => {
    if (refs.generation === generation) return;
    refs.generation = generation;
    controller.resetScope();
    setVersion((n) => n + 1);
  }, [controller, refs, generation]);

  useLayoutEffect(() => {
    controller.flushLayout(() => {
      surfaceRef.current?.getBoundingClientRect();
    });
  });

  useLayoutEffect(() => {
    controller.activate();
    return () => controller.dispose();
  }, [controller]);

  return {
    props: controller.props(),
    error: controller.error,
  };
}
