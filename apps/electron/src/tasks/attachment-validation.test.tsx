import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopShellBridge } from "../../desktop/bridge.ts";
import { AttachManyDialogBody } from "./attach-many-dialog.tsx";
import { AttachmentCompose } from "./attachment-compose.tsx";
import { useAttachmentNativeHandlers } from "./attachment-native-hooks.ts";
import { AttachmentRow } from "./attachment-row.tsx";
import type { TaskAttachment } from "./attachment-state.ts";
import {
  REFUSED_BUNDLE_SEGMENTS,
  REFUSED_EXECUTABLE_EXTENSIONS,
} from "./attachment-validation.ts";
import type { Task } from "./commands.ts";
import { fixtureTask } from "./task-fixture.ts";
import {
  canOpenAttachment,
  canOpenAttachmentLink,
  canRevealAttachment,
  createAttachmentDesktopController,
} from "./use-attachment-desktop.ts";

const taskId = "5c1f3a7e-0b1c-4d2e-9a3b-111111111111" as Task["id"];
const addedAt = "2026-11-21T00:00:00Z" as TaskAttachment["added_at"];

const loadText = async (path: string) => {
  const url = new URL(path, import.meta.url);
  const mod = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => {
          readFileSync(u: URL, enc: "utf8"): string;
        };
      };
    }
  ).process?.getBuiltinModule?.("node:fs");
  return mod ? mod.readFileSync(url, "utf8") : (await fetch(url)).text();
};

function extractSetLiterals(source: string, name: string): readonly string[] {
  const match = source.match(
    new RegExp(`export const ${name}[^=]*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`),
  );
  return [...(match?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
}

const desktopBridge: DesktopShellBridge = {
  openAttachment: async () => ({ ok: true }),
  revealAttachment: async () => ({ ok: true }),
  revealSnapshot: async () => ({ ok: true }),
};

const flushMicrotasks = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

it("allows regular external files outside <dbDir>/attachments for Open/Reveal while refusing unsafe paths and links", () => {
  for (const path of [
    "/work/notes/spec.md",
    "/work/notes/SPEC.MD",
    "/work/docs/guide.pdf",
  ]) {
    const att: TaskAttachment = {
      id: "att-safe-file" as TaskAttachment["id"],
      kind: "file",
      path,
      added_at: addedAt,
    };
    expect(canOpenAttachment(att, desktopBridge), path).toBe(true);
    expect(canRevealAttachment(att, desktopBridge), path).toBe(true);
  }

  for (const unsafePath of [
    "/work/run.sh",
    "/Applications/Evil.app",
    "/work/Evil.app/Contents/Info.plist",
    "/work/../etc/passwd",
    "relative/path.txt",
    "/bad\0path",
  ]) {
    const att: TaskAttachment = {
      id: "att-unsafe-file" as TaskAttachment["id"],
      kind: "file",
      path: unsafePath,
      added_at: addedAt,
    };
    expect(canOpenAttachment(att, desktopBridge), unsafePath).toBe(false);
    expect(canRevealAttachment(att, desktopBridge), unsafePath).toBe(false);
  }

  for (const unsafeUrl of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://user:pass@example.com/",
    "https://user@example.com/",
  ]) {
    const att: TaskAttachment = {
      id: "att-unsafe-link" as TaskAttachment["id"],
      kind: "link",
      url: unsafeUrl,
      added_at: addedAt,
    };
    expect(canOpenAttachmentLink(unsafeUrl), unsafeUrl).toBe(false);
    expect(canOpenAttachment(att, desktopBridge), unsafeUrl).toBe(false);
  }
});

it("invokes desktop openAttachment and revealAttachment for safe external files outside <dbDir>/attachments and skips IPC for unsafe targets", async () => {
  const calls: string[] = [];
  const ctrl = createAttachmentDesktopController({
    getDesktop: () => ({
      openAttachment: async (input) => {
        calls.push(
          input.kind === "link" ? `open:${input.url}` : `open:${input.path}`,
        );
        return { ok: true };
      },
      revealAttachment: async (input) => {
        calls.push(`reveal:${input.path}`);
        return { ok: true };
      },
      revealSnapshot: async () => ({ ok: true }),
    }),
    getProfiler: () => undefined,
    compactNow: () => false,
    onStateChange: () => {},
  });

  for (const safePath of [
    "/work/notes/spec.md",
    "/work/notes/SPEC.MD",
    "/work/docs/guide.pdf",
  ]) {
    const att: TaskAttachment = {
      id: `att-${safePath}` as TaskAttachment["id"],
      kind: "file",
      path: safePath,
      added_at: addedAt,
    };
    await ctrl.open(att, undefined);
    await ctrl.reveal(att, undefined);
  }
  expect(calls).toEqual([
    "open:/work/notes/spec.md",
    "reveal:/work/notes/spec.md",
    "open:/work/notes/SPEC.MD",
    "reveal:/work/notes/SPEC.MD",
    "open:/work/docs/guide.pdf",
    "reveal:/work/docs/guide.pdf",
  ]);

  calls.length = 0;
  for (const unsafe of [
    {
      id: "bad-sh",
      kind: "file",
      path: "/work/deploy.sh",
      added_at: addedAt,
    },
    {
      id: "bad-app",
      kind: "file",
      path: "/Applications/Evil.app",
      added_at: addedAt,
    },
    {
      id: "bad-trav",
      kind: "file",
      path: "/work/../etc/passwd",
      added_at: addedAt,
    },
    {
      id: "bad-file-url",
      kind: "link",
      url: "file:///etc/passwd",
      added_at: addedAt,
    },
    {
      id: "bad-cred-url",
      kind: "link",
      url: "https://user:pass@example.com/",
      added_at: addedAt,
    },
  ] as unknown as readonly TaskAttachment[]) {
    await ctrl.open(unsafe, undefined);
    await ctrl.reveal(unsafe, undefined);
  }
  expect(calls).toEqual([]);
});

it("refuses unsafe files at native file-chooser attach time while allowing regular local files outside <dbDir>/attachments", async () => {
  const submitted: unknown[] = [];
  const errors: string[] = [];
  const batchCalls: Array<{
    readonly items: unknown;
    readonly notice: string | undefined;
  }> = [];

  const runChooser = async (picked: readonly string[]) => {
    submitted.length = 0;
    errors.length = 0;
    batchCalls.length = 0;
    const handlers = useAttachmentNativeHandlers({
      fileChooser: { chooseFiles: async () => picked },
      canInteract: true,
      task: { id: taskId, version: 2 as Task["version"] },
      clearErrors: () => {},
      submitAttach: (call) => {
        submitted.push(call);
      },
      markResyncPending: () => {},
      onOpenBatchItems: (items, notice) => {
        batchCalls.push({ items, notice });
      },
      onSubmitImageFile: () => {},
      onLocalError: (message) => {
        errors.push(message);
      },
    });
    handlers.chooseFiles();
    await flushMicrotasks();
  };

  await runChooser(["/work/run.sh"]);
  expect(submitted).toHaveLength(0);
  expect(batchCalls).toHaveLength(0);
  expect(errors.length).toBeGreaterThan(0);

  await runChooser(["/work/notes.md", "/work/run.sh"]);
  expect(submitted).toHaveLength(0);
  expect(errors.length).toBeGreaterThan(0);
  expect(batchCalls).toEqual([
    {
      items: [{ kind: "file", path: "/work/notes.md" }],
      notice: errors[0],
    },
  ]);

  await runChooser(["/work/notes.md"]);
  expect(errors).toHaveLength(0);
  expect(submitted).toHaveLength(1);
});

it("replaces HiddenValue on AttachmentRow with truncated path and accessible @ui-sdk/react/menu context menu", () => {
  const fileAtt: TaskAttachment = {
    id: "att-file" as TaskAttachment["id"],
    kind: "file",
    path: "/work/docs/architecture-overview-v2.md",
    name: "Architecture overview",
    added_at: addedAt,
  };
  const linkAtt: TaskAttachment = {
    id: "att-link" as TaskAttachment["id"],
    kind: "link",
    url: "https://example.com/plan",
    label: "Launch plan",
    added_at: addedAt,
  };

  const html = renderToStaticMarkup(
    <AttachmentRow
      attachment={fileAtt}
      index={0}
      reveal={true}
      canInteract={true}
      busy={false}
      isLoadingPreview={false}
      isEditingLabel={false}
      labelDraft=""
      onLabelDraftChange={() => {}}
      onTogglePreview={() => {}}
      onToggleEditLabel={() => {}}
      onSaveLabel={() => {}}
      onCancelEditLabel={() => {}}
      onDetach={() => {}}
      defaultContextMenuOpen={true}
    />,
  );
  expect(html).not.toContain('data-slot="switch"');
  expect(html).not.toContain("Reveal Architecture overview");
  expect(html).toContain('data-slot="menu-context-trigger"');
  expect(html).toContain('tabindex="0"');
  expect(html).toContain('data-testid="attachment-path-att-file"');
  expect(html).toContain('data-slot="menu-content"');
  expect(html).toContain('data-slot="menu-group-label"');
  expect(html).toContain('data-slot="menu-separator"');
  expect(html).toContain("/work/docs/architecture-overview-v2.md");
  expect(html).toContain("Copy path");
  expect(html).toContain("Open");
  expect(html).toContain("Reveal in Finder");
  expect(html).toContain("Rename label");
  expect(html).toContain("Detach");

  const linkMenuHtml = renderToStaticMarkup(
    <AttachmentRow
      attachment={linkAtt}
      index={1}
      reveal={true}
      canInteract={true}
      busy={false}
      isLoadingPreview={false}
      isEditingLabel={false}
      labelDraft=""
      onLabelDraftChange={() => {}}
      onTogglePreview={() => {}}
      onToggleEditLabel={() => {}}
      onSaveLabel={() => {}}
      onCancelEditLabel={() => {}}
      onDetach={() => {}}
      defaultContextMenuOpen={true}
    />,
  );
  expect(linkMenuHtml).toContain("Copy URL");
  expect(linkMenuHtml).toContain("https://example.com/plan");
  expect(linkMenuHtml).not.toContain("Reveal in Finder");
});

it("renders pre-existing unsafe attachments as blocked and non-clickable while retaining Copy and Detach", () => {
  const blockedCases: readonly TaskAttachment[] = [
    {
      id: "att-bad-file-url",
      kind: "link",
      url: "file:///etc/passwd",
      added_at: "2026-11-21T00:00:00Z",
    },
    {
      id: "att-bad-creds",
      kind: "link",
      url: "https://user:pass@example.com/",
      added_at: "2026-11-21T00:00:00Z",
    },
    {
      id: "att-bad-sh",
      kind: "file",
      path: "/work/deploy.sh",
      added_at: "2026-11-21T00:00:00Z",
    },
    {
      id: "att-bad-app",
      kind: "file",
      path: "/Applications/Evil.app",
      added_at: "2026-11-21T00:00:00Z",
    },
  ] as unknown as readonly TaskAttachment[];

  for (const attachment of blockedCases) {
    const html = renderToStaticMarkup(
      <AttachmentRow
        attachment={attachment}
        index={0}
        reveal={false}
        canInteract={true}
        busy={false}
        isLoadingPreview={false}
        isEditingLabel={false}
        labelDraft=""
        onLabelDraftChange={() => {}}
        onTogglePreview={() => {}}
        onToggleEditLabel={() => {}}
        onSaveLabel={() => {}}
        onCancelEditLabel={() => {}}
        onDetach={() => {}}
        desktop={{
          missing: false,
          canOpen: false,
          canReveal: false,
          onOpen: () => {},
          onReveal: () => {},
        }}
        defaultContextMenuOpen={true}
      />,
    );
    expect(html, attachment.id).toContain("data-blocked=");
    expect(html, attachment.id).toContain(
      `data-testid="blocked-attachment-${attachment.id}"`,
    );
    expect(html, attachment.id).toContain('<span class="attachment-name"');
    expect(html, attachment.id).not.toContain(
      '<button type="button" class="attachment-name"',
    );
    expect(html, attachment.id).toMatch(
      new RegExp(
        `data-testid="open-attachment-${attachment.id}"[^>]*disabled=""`,
      ),
    );
    expect(html, attachment.id).toMatch(
      /role="menuitem"[^>]*aria-disabled="true"[^>]*>Open</,
    );
    const copyMenuLabel = attachment.kind === "link" ? "Copy URL" : "Copy path";
    expect(html, attachment.id).toMatch(
      new RegExp(`role="menuitem"[^>]*tabindex="-1">${copyMenuLabel}<`),
    );
    expect(html, attachment.id).toMatch(
      /role="menuitem"[^>]*data-destructive="">Detach</,
    );
  }
});

it("keeps refused executable/bundle sets synced with host desktop-shell-paths and validates compose and batch seeds", async () => {
  const hostSrc = await loadText("../../desktop/refused-file-types.ts");
  const hostExec = extractSetLiterals(hostSrc, "REFUSED_EXECUTABLE_EXTENSIONS");
  const hostBundles = extractSetLiterals(hostSrc, "REFUSED_BUNDLE_SEGMENTS");
  expect(hostExec.length).toBeGreaterThan(20);
  expect(hostBundles.length).toBeGreaterThan(3);
  expect([...REFUSED_EXECUTABLE_EXTENSIONS].sort()).toEqual(
    [...hostExec].sort(),
  );
  expect([...REFUSED_BUNDLE_SEGMENTS].sort()).toEqual([...hostBundles].sort());

  const unsafeComposeHtml = renderToStaticMarkup(
    <AttachmentCompose
      kind="link"
      targetText="file:///etc/passwd"
      nameText=""
      labelText=""
      addOpen={true}
      canInteract={true}
      busy={false}
      unknown={false}
      onAddOpenChange={() => {}}
      onKindChange={() => {}}
      onTargetChange={() => {}}
      onNameChange={() => {}}
      onLabelChange={() => {}}
      onAttach={() => {}}
      onOpenBatch={() => {}}
      onPickImage={() => {}}
    />,
  );
  expect(unsafeComposeHtml).toContain('aria-invalid="true"');
  expect(unsafeComposeHtml).toContain(
    'data-testid="attachment-validation-error"',
  );
  expect(unsafeComposeHtml).toContain("file:// links are blocked");

  const t = fixtureTask({ id: taskId });
  const snap = {
    profile_id: "profile-1",
    through: { generation: "G1", seq: 1 },
    tasks: new Map([[t.id, t]]),
    dependencies: new Map(),
    catalog: {
      projects: [],
      tags: [],
      profile: { id: "profile-1", name: "Work" },
    },
  } as unknown as ProfileSnapshot;

  const batchUnsafeSeedHtml = renderToStaticMarkup(
    <Dialog open>
      <AttachManyDialogBody
        snapshot={snap}
        seedItems={[
          { kind: "file", path: "/work/notes.md" },
          { kind: "file", path: "/work/deploy.sh" },
        ]}
        canWrite={true}
        pending={false}
        write={{
          state: { kind: "idle" },
          submit: () => false,
          reset: () => {},
          stopWaiting: () => {},
          surface: { current: null },
          receipt: { current: null },
        }}
        onClose={() => {}}
      />
    </Dialog>,
  );
  expect(batchUnsafeSeedHtml).toContain('data-testid="attach-many-seed-error"');
  expect(batchUnsafeSeedHtml).toContain("/work/notes.md");
  expect(batchUnsafeSeedHtml).not.toContain("/work/deploy.sh");
  expect(batchUnsafeSeedHtml).toContain("1 Attachments queued");
});
