import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate } from "../../../scripts/test-files.ts";
import {
  buildAppMenuTemplate,
  createAppMenuController,
  installAppMenu,
} from "../desktop/app-menu.ts";
import {
  createClipboardCopyHandler,
  createFileChooser,
  fileNameForImageMime,
  MAX_TASK_ID_UTF16_LENGTH,
  normalizeClipboardImageMime,
  readClipboardImage,
  readClipboardImageFromSource,
  validateMermaidCopy,
  validateTaskIdCopy,
} from "../desktop/clipboard-native.ts";
import { encryptedCredentials } from "../desktop/credentials.ts";
import {
  createDesktopStateStore,
  createFileDesktopStateStore,
  createMemoryDesktopStateStore,
  cursorStateFromSnapshot,
  DESKTOP_STATE_FILE,
  DESKTOP_STATE_VERSION,
  parseDesktopState,
  resolveInitialSnapshot,
  serializeProfileSnapshot,
} from "../desktop/desktop-state.ts";
import {
  createWindowLifecycleController,
  type LifecycleApp,
  type LifecycleCloseEvent,
  type LifecycleMainWindow,
} from "../desktop/window-lifecycle.ts";
import { fixtureTask } from "../src/tasks/task-fixture.ts";

const now = Task.fields.created_at.make("2026-11-24T10:00:00Z");

function makeBootstrapFixture(): Bootstrap {
  const pid = Task.fields.profile_id.make("work");
  const task = fixtureTask({
    id: Task.fields.id.make("task-1"),
    profile_id: pid,
    title: "Prepare release notes",
    priority: "P2",
    energy: 2,
  });
  const empty = (name: string) => ({ name, task_ids: [] });
  return {
    kind: "bootstrap",
    profile_id: pid,
    cursor: "cursor-1",
    through: { generation: "initial", seq: 7 },
    view_clock: { now, day: "2026-11-24", time_zone: "UTC" },
    tasks: [task],
    dependencies: [],
    graph: [
      {
        task_id: task.id,
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 2, unweighted: 0 },
      },
    ],
    catalog: {
      profile: { id: pid, name: "Work", created_at: now, updated_at: now },
      projects: [],
      tags: [],
      counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
      views: {
        all: [
          empty("P1"),
          { name: "P2", task_ids: [task.id] },
          empty("P3"),
          empty("P4"),
        ],
        today: [empty("Overdue"), empty("Due today"), empty("Scheduled today")],
        overdue: [empty("Overdue")],
        scheduled: [empty("Scheduled")],
        inbox: [{ name: "Inbox", task_ids: [task.id] }],
      },
      dependency_order: [task.id],
      lightest_first: [task.id],
    },
    series: [],
  } as unknown as Bootstrap;
}

describe("desktop-state persistence", () => {
  it("persists cursor, materialized view, and quickAddDraft atomically at 0o600 across restarts", () => {
    const scratch = createScratchDirectory("wave7-state-");
    try {
      const userData = join(scratch.path, "user-data");
      const store = createDesktopStateStore({ userData, scratch: false });
      const snapshot = profileSnapshotFromBootstrap(makeBootstrapFixture());

      store.setProfileCursorState("work", cursorStateFromSnapshot(snapshot));
      store.setQuickAddDraft("work", "Buy milk p1 @Home");
      store.setQuickAddDraft("personal", "Call dentist");

      const stateFile = join(userData, DESKTOP_STATE_FILE);
      expect(existsSync(stateFile)).toBe(true);
      expect(isPrivate(stateFile)).toBe(true);
      const onDisk = JSON.parse(readFileSync(stateFile, "utf8")) as {
        version: number;
        profiles: Record<string, { quickAddDraft?: string }>;
      };
      expect(onDisk.version).toBe(DESKTOP_STATE_VERSION);
      expect(onDisk.profiles.work?.quickAddDraft).toBe("Buy milk p1 @Home");

      const restarted = createDesktopStateStore({ userData, scratch: false });
      expect(restarted.getQuickAddDraft("work")).toBe("Buy milk p1 @Home");
      expect(restarted.getQuickAddDraft("personal")).toBe("Call dentist");
      expect(restarted.getQuickAddDraft("missing")).toBe("");
      const restored = restarted.getInitialSnapshot("work");
      expect(restored?.cursor).toBe("cursor-1");
      expect(restored?.through).toEqual({ generation: "initial", seq: 7 });
      expect(restored?.tasks.get(Task.fields.id.make("task-1"))?.title).toBe(
        "Prepare release notes",
      );

      restarted.setQuickAddDraft("work", "");
      expect(restarted.getQuickAddDraft("work")).toBe("");
      expect(restarted.getInitialSnapshot("work")?.cursor).toBe("cursor-1");
      restarted.clearProfile("work");
      expect(restarted.getProfileState("work")).toBeUndefined();
      expect(restarted.getQuickAddDraft("personal")).toBe("Call dentist");
    } finally {
      scratch.remove();
    }
  });

  it("recovers from corrupt JSON, mismatches, and enforces scratch memory isolation", () => {
    const scratch = createScratchDirectory("wave7-state-recover-");
    try {
      const userData = join(scratch.path, "user-data");
      mkdirSync(userData, { recursive: true });
      const filePath = join(userData, DESKTOP_STATE_FILE);
      writeFileSync(filePath, "{corrupt json!!!");
      expect(createFileDesktopStateStore(filePath).readState()).toEqual({
        version: DESKTOP_STATE_VERSION,
        profiles: {},
      });

      expect(
        parseDesktopState({
          version: DESKTOP_STATE_VERSION,
          profiles: {
            ["__proto__"]: { quickAddDraft: "ignored" },
            work: {
              quickAddDraft: "Kept draft",
              cursorState: {
                cursor: "c1",
                generation: "initial",
                through: { generation: "initial", seq: 1 },
                viewClock: { now, day: "2026-11-24", time_zone: "UTC" },
                materializedView: { broken: true },
              },
            },
          },
        }),
      ).toMatchObject({
        version: DESKTOP_STATE_VERSION,
        profiles: { work: { quickAddDraft: "Kept draft" } },
      });

      const cs = cursorStateFromSnapshot(
        profileSnapshotFromBootstrap(makeBootstrapFixture()),
      );
      const withoutView = {
        cursor: cs.cursor,
        generation: cs.generation,
        through: cs.through,
        viewClock: cs.viewClock,
      };
      const r2 = { generation: "r2", through: { generation: "r2", seq: 7 } };
      for (const [pid, bad] of [
        ["home", cs],
        ["work", { ...cs, cursor: "other" as Bootstrap["cursor"] }],
        ["work", { ...cs, ...r2 }],
        ["work", withoutView],
      ] as const) {
        expect(resolveInitialSnapshot(pid, bad)).toBeUndefined();
      }
      expect(
        serializeProfileSnapshot(
          profileSnapshotFromBootstrap(makeBootstrapFixture()),
        ).tasks,
      ).toHaveLength(1);

      const scratchDir = join(scratch.path, "scratch-user-data");
      const mem = createDesktopStateStore({
        userData: scratchDir,
        scratch: true,
      });
      mem.setQuickAddDraft("work", "Ephemeral draft");
      mem.setProfileCursorState("work", cs);
      expect(mem.getQuickAddDraft("work")).toBe("Ephemeral draft");
      expect(existsSync(join(scratchDir, DESKTOP_STATE_FILE))).toBe(false);

      const pureMem = createMemoryDesktopStateStore();
      pureMem.setQuickAddDraft("work", "Draft");
      pureMem.setEditorDraft("home", {
        taskId: "t-1",
        title: "Editor draft",
        updatedAt: "2026-11-30T10:00:00Z",
      });
      expect(pureMem.getLastProfileId()).toBe("home");
      expect(pureMem.getDraftSummaries("home")).toEqual([
        {
          profileId: "work",
          hasQuickAddDraft: true,
          quickAddPreview: "Draft",
          editorDraftCount: 0,
          editorDrafts: [],
        },
      ]);
      pureMem.clearAll();
      expect(pureMem.getLastProfileId()).toBeUndefined();
      expect(pureMem.readState().profiles).toEqual({});
    } finally {
      scratch.remove();
    }
  });
});

function fakeLifecycleApp(): LifecycleApp & {
  emit(event: "before-quit" | "activate" | "window-all-closed"): void;
  quitCount: number;
  listenerCount(event: string): number;
} {
  const listeners = new Map<string, Set<() => void>>();
  const app = {
    quitCount: 0,
    on: (event: string, fn: () => void) =>
      listeners.set(event, (listeners.get(event) ?? new Set()).add(fn)),
    removeListener: (event: string, fn: () => void) =>
      listeners.get(event)?.delete(fn),
    quit: () => app.quitCount++,
    emit(event: "before-quit" | "activate" | "window-all-closed") {
      for (const fn of [...(listeners.get(event) ?? [])]) fn();
    },
    listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
  };
  return app;
}

function fakeLifecycleWindow(): LifecycleMainWindow & {
  triggerClose(): boolean;
  stats: { shown: number; hidden: number; focused: number; restored: number };
  minimized: boolean;
  destroyed: boolean;
} {
  const listeners = new Set<(event: LifecycleCloseEvent) => void>();
  const stats = { shown: 0, hidden: 0, focused: 0, restored: 0 };
  const bump = (k: keyof typeof stats) => () => {
    stats[k]++;
  };
  const win = {
    stats,
    minimized: false,
    destroyed: false,
    isDestroyed: () => win.destroyed,
    isMinimized: () => win.minimized,
    restore() {
      win.minimized = false;
      win.stats.restored++;
    },
    show: bump("shown"),
    hide: bump("hidden"),
    focus: bump("focused"),
    close() {
      win.destroyed = true;
    },
    on: (_: "close", fn: (e: LifecycleCloseEvent) => void) => listeners.add(fn),
    removeListener: (_: "close", fn: (e: LifecycleCloseEvent) => void) =>
      listeners.delete(fn),
    triggerClose() {
      let prevented = false;
      const ev = {
        preventDefault() {
          prevented = true;
        },
      };
      for (const fn of [...listeners]) fn(ev);
      return prevented;
    },
  };
  return win;
}

describe("window-lifecycle controller", () => {
  it("hides on close in stock mode, restores/recreates on activate, and cleans up on before-quit", async () => {
    const app = fakeLifecycleApp();
    let activeWin = fakeLifecycleWindow();
    let cleanupCalls = 0;
    let recreateCalls = 0;
    const events: string[] = [];

    const controller = createWindowLifecycleController({
      app,
      scratch: false,
      getMainWindow: () => activeWin,
      recreateMainWindow: async () => {
        recreateCalls++;
        activeWin = fakeLifecycleWindow();
        return activeWin;
      },
      onBeforeQuit: () => cleanupCalls++,
      observe: (event) => events.push(event),
    });

    expect(activeWin.triggerClose()).toBe(true);
    expect(activeWin.stats.hidden).toBe(1);
    expect(app.quitCount).toBe(0);

    activeWin.minimized = true;
    app.emit("activate");
    await Promise.resolve();
    expect(activeWin.stats).toMatchObject({
      restored: 1,
      shown: 1,
      focused: 1,
    });

    activeWin.destroyed = true;
    const recreated = await controller.showMainWindow();
    expect(recreateCalls).toBe(1);
    expect(recreated).toBe(activeWin);
    expect(activeWin.stats).toMatchObject({ shown: 1, focused: 1 });

    app.emit("before-quit");
    expect(controller.isQuitting()).toBe(true);
    expect(cleanupCalls).toBe(1);
    expect(activeWin.triggerClose()).toBe(false);
    controller.requestQuit();
    expect(cleanupCalls).toBe(1);
    expect(app.quitCount).toBe(1);
    expect(events).toEqual(["window-hidden", "window-shown", "window-shown"]);

    controller.dispose();
    expect(app.listenerCount("before-quit")).toBe(0);
    expect(app.listenerCount("activate")).toBe(0);
  });

  it("allows direct window close without hiding in scratch mode", () => {
    const app = fakeLifecycleApp();
    const win = fakeLifecycleWindow();
    const controller = createWindowLifecycleController({
      app,
      scratch: true,
      getMainWindow: () => win,
    });
    expect(win.triggerClose()).toBe(false);
    expect(win.stats.hidden).toBe(0);
    controller.dispose();
  });
});

describe("app-menu native items and controller", () => {
  it("builds full macOS and non-macOS menus with compact tracking and focused-window appearance callback", () => {
    const calls: unknown[] = [];
    const macMenu = buildAppMenuTemplate({
      appName: "Todo",
      platform: "darwin",
      compact: true,
      onOpenSettings: () => {
        calls.push("settings");
      },
      onQuickAdd: () => {
        calls.push("quick-add");
      },
      onShowTodo: () => {
        calls.push("show");
      },
      onToggleCompact: () => {
        calls.push("compact");
      },
      onToggleAppearance: (focused) => {
        calls.push(["appearance", focused]);
      },
      onOpenDiagnostics: () => {
        calls.push("diagnostics");
      },
    });

    const appMenuItem = macMenu[0];
    const appList = Array.isArray(appMenuItem?.submenu)
      ? appMenuItem.submenu
      : [];
    const roles = (list: typeof appList) =>
      list.flatMap((i) => (i.role ? [i.role] : [])).join(",");
    expect(roles(appList)).toBe("about,services,hide,hideOthers,unhide,quit");

    const findLabel = (list: typeof appList, label: string) =>
      list.find((item) => item.label === label);
    const clickItem = (item: (typeof appList)[number] | undefined, w?: never) =>
      item?.click?.({} as never, w, {} as never);
    const settingsItem = findLabel(appList, "Settings…");
    const quickAddItem = findLabel(appList, "Quick add");
    expect(settingsItem?.accelerator).toBe("CommandOrControl+,");
    expect(quickAddItem?.accelerator).toBe("CommandOrControl+Shift+N");
    clickItem(settingsItem);
    clickItem(quickAddItem);
    clickItem(findLabel(appList, "Show Todo"));

    const viewMenu = findLabel(macMenu, "View");
    const viewList = Array.isArray(viewMenu?.submenu) ? viewMenu.submenu : [];
    const compactItem = findLabel(viewList, "Compact mode");
    const appearanceItem = findLabel(viewList, "Toggle appearance");
    expect(compactItem).toMatchObject({
      type: "checkbox",
      accelerator: "CommandOrControl+Shift+M",
      checked: true,
    });
    expect(appearanceItem?.accelerator).toBe("CommandOrControl+Shift+L");
    expect(roles(viewList)).toBe(
      "reload,forceReload,toggleDevTools,resetZoom," +
        "zoomIn,zoomOut,togglefullscreen",
    );

    const fakeFocused = { id: 42 } as never;
    clickItem(compactItem);
    clickItem(appearanceItem, fakeFocused);
    expect(calls).toEqual([
      "settings",
      "quick-add",
      "show",
      "compact",
      ["appearance", fakeFocused],
    ]);

    const linuxFile = findLabel(
      buildAppMenuTemplate({
        appName: "Todo",
        platform: "linux",
        onOpenDiagnostics() {},
      }),
      "File",
    );
    const linuxSub = Array.isArray(linuxFile?.submenu) ? linuxFile.submenu : [];
    expect(linuxSub.map((item) => item.label)).toEqual(
      expect.arrayContaining(["Settings…", "Quick add", "Show Todo"]),
    );
    expect(roles(linuxSub)).toContain("quit");

    const installed: Array<{ template: unknown[] } | null> = [];
    const menuApi = {
      buildFromTemplate: (template: unknown[]) => ({ template }),
      setApplicationMenu: (menu: { template: unknown[] } | null) => {
        installed.push(menu);
      },
    };
    const base = {
      menuApi,
      appName: "Todo",
      platform: "darwin" as const,
      onOpenDiagnostics() {},
    };
    const controller = createAppMenuController({
      ...base,
      scratch: false,
      compact: false,
    });
    expect(controller.getCompact()).toBe(false);
    controller.setCompact(true);
    expect(controller.getCompact()).toBe(true);
    expect(installed).toHaveLength(2);
    expect(installAppMenu({ ...base, scratch: true })).toBeNull();
    expect(installed[2]).toBeNull();
  });
});

describe("credentials safeStorage corrupt-ciphertext recovery", () => {
  it("clears corrupt or empty ciphertext on read while preserving unavailable-encryption error", () => {
    const scratch = createScratchDirectory("wave7-cred-");
    try {
      const path = join(scratch.path, "credential");
      let available = true;
      const creds = encryptedCredentials(path, {
        isEncryptionAvailable: () => available,
        encryptString: (value: string) => Buffer.from(`enc:${value}`, "utf8"),
        decryptString(buffer: Buffer) {
          const text = buffer.toString("utf8");
          if (!text.startsWith("enc:")) throw new Error("Corrupt ciphertext.");
          return text.slice(4);
        },
      });

      for (const bad of [
        Buffer.from([0xde, 0xad, 0xbe, 0xef]),
        Buffer.alloc(0),
      ]) {
        writeFileSync(path, bad);
        expect(creds.read()).toBeNull();
        expect(existsSync(path)).toBe(false);
      }

      creds.store("session-token-123");
      expect(creds.read()).toBe("session-token-123");
      available = false;
      expect(() => creds.read()).toThrow(
        "Todo credential encryption is unavailable.",
      );
      expect(existsSync(path)).toBe(true);
    } finally {
      scratch.remove();
    }
  });
});

describe("clipboard-native copy, image paste, and multi-file chooser", () => {
  it("validates Task ids and Mermaid strings before writing to clipboard", () => {
    const written: string[] = [];
    const handler = createClipboardCopyHandler({
      writeText: (text) => written.push(text),
    });

    const maxAsciiId = "a".repeat(MAX_TASK_ID_UTF16_LENGTH);
    const surrogateId = "😀".repeat(64);
    expect(surrogateId.length).toBe(128);
    expect(handler.copyTaskId(maxAsciiId)).toBe(maxAsciiId);
    expect(handler.copyTaskId(surrogateId)).toBe(surrogateId);
    const badIds = [
      `${maxAsciiId}x`,
      "task\nid",
      "task\u0000id",
      "task\u007fid",
      "   ",
    ];
    for (const bad of badIds) expect(() => validateTaskIdCopy(bad)).toThrow();

    const mermaid = "flowchart TD\n  A-->B\n";
    expect(validateMermaidCopy(mermaid)).toBe(mermaid);
    expect(handler.copy({ kind: "mermaid", text: mermaid })).toBe(mermaid);
    expect(() => validateMermaidCopy("flowchart TD\u0007")).toThrow();
    expect(written).toEqual([maxAsciiId, surrogateId, mermaid]);
  });

  it("reads supported clipboard image formats and returns null when absent", () => {
    for (const [fmt, mime] of [
      ["public.png", "image/png"],
      ["image/jpg", "image/jpeg"],
      ["com.compuserve.gif", "image/gif"],
      ["org.webmproject.webp", "image/webp"],
      ["image/svg+xml", null],
    ] as const) {
      expect(normalizeClipboardImageMime(fmt)).toBe(mime);
    }
    expect(fileNameForImageMime("image/jpeg")).toBe("clipboard-image.jpg");

    const png = Uint8Array.from([137, 80, 78, 71]);
    const jpg = Uint8Array.from([0xff, 0xd8, 0xff]);
    const zero = new Uint8Array(0);
    expect(
      readClipboardImage({
        availableFormats: () => ["text/plain", "image/jpeg"],
        readBuffer: (f) => (f === "image/jpeg" ? jpg : zero),
      }),
    ).toMatchObject({ bytes: jpg, mimeType: "image/jpeg" });
    expect(
      readClipboardImage({
        availableFormats: () => ["public.tiff"],
        readBuffer: () => zero,
        readImage: () => ({ isEmpty: () => false, toPNG: () => png }),
      }),
    ).toEqual({
      bytes: png,
      mimeType: "image/png",
      fileName: "clipboard-image.png",
    });
    expect(
      readClipboardImage({
        availableFormats: () => ["text/plain", "image/svg+xml"],
        readBuffer: () => Uint8Array.from([1, 2, 3]),
      }),
    ).toBeNull();
    expect(() =>
      readClipboardImage(
        { availableFormats: () => ["image/png"], readBuffer: () => png },
        { maxBytes: 3 },
      ),
    ).toThrow("Todo clipboard image exceeds maximum size.");
  });

  it("reads clipboard images from Electron 44 async Clipboard.read()", async () => {
    const png = Uint8Array.from([137, 80, 78, 71]);
    await expect(
      readClipboardImageFromSource({
        async read() {
          return [
            {
              types: ["text/plain", "image/png"],
              async getType(mime) {
                if (mime !== "image/png") {
                  return { title: "ignored", url: "https://example.invalid" };
                }
                return {
                  async arrayBuffer() {
                    return png.buffer.slice(
                      png.byteOffset,
                      png.byteOffset + png.byteLength,
                    );
                  },
                };
              },
            },
          ];
        },
      }),
    ).resolves.toEqual({
      bytes: png,
      mimeType: "image/png",
      fileName: "clipboard-image.png",
    });
  });

  it("configures multi-file OS dialog and returns empty list on cancel", async () => {
    const calls: unknown[] = [];
    const picked = ["/tmp/a.txt", "/tmp/b.png"];
    let nextResult = { canceled: false, filePaths: picked };
    const chooser = createFileChooser(
      {
        async showOpenDialog(options) {
          calls.push(options);
          return nextResult;
        },
      },
      { title: "Attach files", buttonLabel: "Attach" },
    );

    await expect(chooser.chooseFiles()).resolves.toEqual(picked);
    expect(calls[0]).toEqual({
      title: "Attach files",
      buttonLabel: "Attach",
      properties: ["openFile", "multiSelections"],
    });
    nextResult = { canceled: true, filePaths: ["/tmp/ignored.txt"] };
    await expect(chooser.chooseFiles()).resolves.toEqual([]);
  });
});
