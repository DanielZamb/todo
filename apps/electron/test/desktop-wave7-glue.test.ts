import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "@effect/vitest";
import { profileSnapshotFromBootstrap } from "@todo/client-core";
import { type Bootstrap, Task } from "@todo/contract";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { assetPolicy } from "../desktop/asset-policy.ts";
import {
  channels,
  type DesktopAppearance,
  type DesktopBridge,
} from "../desktop/bridge.ts";
import { memoryCredentials } from "../desktop/credentials.ts";
import { installBridge } from "../desktop/ipc.ts";
import { createDesktopNativeRuntime } from "../desktop/native-runtime.ts";
import { createSessionStatePersistence } from "../src/session/session-state-persistence.ts";

function makeBootstrap(): Bootstrap {
  const pid = Task.fields.profile_id.make("work");
  const now = Task.fields.created_at.make("2026-11-24T12:00:00Z");
  const task = {
    id: Task.fields.id.make("task-glue-1"),
    profile_id: pid,
    title: "Wire Wave 7",
    description: "",
    status: "open",
    priority: "P2",
    energy: 1,
    project_id: null,
    due_at: null,
    scheduled_at: null,
    estimate_min: null,
    occurrence: null,
    legacy_series_detached: false,
    source: "manual",
    external_id: null,
    version: 1,
    created_at: now,
    updated_at: now,
    completed_at: null,
    deleted_at: null,
    tags: [],
    attachments: [],
  } as unknown as Bootstrap["tasks"][number];
  const empty = (name: string) => ({ name, task_ids: [] });
  return {
    kind: "bootstrap",
    profile_id: pid,
    cursor: "c-wave7",
    through: { generation: "initial", seq: 4 },
    view_clock: { now, day: "2026-11-24", time_zone: "UTC" },
    tasks: [task],
    dependencies: [],
    graph: [
      {
        task_id: task.id,
        ready: true,
        blocked: false,
        open_blocker_count: 0,
        remaining_energy: { energy: 1, unweighted: 0 },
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

function fakeWebContents(id: number, url: string) {
  let destroyed = false;
  const handlers = new Map<string, (e: unknown, v: unknown) => unknown>();
  const sent: Array<{ channel: string; args: unknown[] }> = [];
  const contents = {
    id,
    mainFrame: { url },
    isDestroyed: () => destroyed,
    send(channel: string, ...args: unknown[]) {
      sent.push({ channel, args });
    },
    ipc: {
      handle(channel: string, fn: (e: unknown, v: unknown) => unknown) {
        handlers.set(channel, fn);
      },
    },
    session: {
      webRequest: { onBeforeRequest: () => {} },
      on: () => {},
      setPermissionCheckHandler: () => {},
      setPermissionRequestHandler: () => {},
    },
    setWindowOpenHandler: () => {},
    on: () => contents,
    once: () => contents,
  };
  return {
    contents,
    sent,
    destroy() {
      destroyed = true;
    },
    invoke(channel: string, value?: unknown, frameOverride?: unknown) {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`Missing handler for ${channel}`);
      return fn(
        {
          sender: contents,
          senderFrame: frameOverride ?? contents.mainFrame,
        },
        value,
      );
    },
  };
}

function fakeDesktopWindow(id: number, url: string) {
  const wc = fakeWebContents(id, url);
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  let destroyed = false;
  let visible = false;
  const win = {
    isDestroyed: () => destroyed,
    isMinimized: () => false,
    isVisible: () => visible,
    restore() {},
    show() {
      visible = true;
    },
    hide() {
      visible = false;
    },
    focus() {},
    close() {
      let prevented = false;
      const ev = {
        preventDefault() {
          prevented = true;
        },
      };
      for (const fn of [...(listeners.get("close") ?? [])]) fn(ev);
      if (!prevented) {
        destroyed = true;
        for (const fn of [...(listeners.get("closed") ?? [])]) fn();
      }
    },
    getBounds: () => ({ x: 10, y: 10, width: 900, height: 680 }),
    setBounds() {},
    loadFile: async () => {},
    on(event: string, listener: (...args: unknown[]) => void) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return win;
    },
    once(event: string, listener: (...args: unknown[]) => void) {
      return win.on(event, listener);
    },
    webContents: wc.contents,
    sent: wc.sent,
  };
  return win;
}

describe("Wave 7 desktop glue", () => {
  it("allows settings and tray query URLs cleanly while refusing foreign origins", () => {
    const scratch = createScratchDirectory("wave7-policy-");
    try {
      const rendererDir = join(scratch.path, "app/dist/renderer");
      mkdirSync(rendererDir, { recursive: true });
      const entry = pathToFileURL(join(rendererDir, "index.html")).href;
      const policy = assetPolicy(entry, () => undefined);
      expect(policy.entryPage(`${entry}?window=diagnostics`)).toBe(true);
      expect(policy.entryPage(`${entry}?window=settings`)).toBe(true);
      expect(policy.entryPage(`${entry}?window=tray-quick-add`)).toBe(true);
      expect(policy.entryPage(`${entry}?window=settings#settings`)).toBe(true);
      expect(policy.entryPage(`${entry}?window=other`)).toBe(false);
      expect(policy.entryPage("https://evil.example/index.html")).toBe(false);
    } finally {
      scratch.remove();
    }
  });

  it("wires state, clipboard, file chooser, settings, tray, and lifecycle in native runtime & IPC", async () => {
    const scratch = createScratchDirectory("wave7-glue-");
    try {
      const appDir = join(scratch.path, "app");
      const userData = join(scratch.path, "user-data");
      mkdirSync(join(appDir, "dist/renderer"), { recursive: true });
      mkdirSync(userData, { recursive: true });
      const entry = pathToFileURL(
        join(appDir, "dist/renderer/index.html"),
      ).href;
      const policy = assetPolicy(entry, () => undefined);
      const writtenClipboard: string[] = [];
      const appListeners = new Map<string, Set<() => void>>();
      const appStub = {
        on(event: string, listener: () => void) {
          const set = appListeners.get(event) ?? new Set();
          set.add(listener);
          appListeners.set(event, set);
        },
        removeListener(event: string, listener: () => void) {
          appListeners.get(event)?.delete(listener);
        },
        quit: vi.fn(),
      };
      let compactState = false;
      const mainWin = fakeDesktopWindow(1, entry);
      const diagWin = fakeDesktopWindow(2, `${entry}#diagnostics`);
      const diagAppListeners = new Set<
        (a: DesktopAppearance, src?: number) => void
      >();
      const diagAuthListeners = new Set<(src?: number) => void>();
      let diagAppearance: DesktopAppearance | undefined;
      const diagnosticsHost = {
        open: vi.fn(async () => {}),
        getWindow: () => diagWin,
        getAppearance: () => diagAppearance,
        setAppearance(next: DesktopAppearance, sourceId?: number) {
          diagAppearance = next;
          for (const fn of diagAppListeners) fn(next, sourceId);
        },
        subscribeAppearance(fn: (a: DesktopAppearance, src?: number) => void) {
          diagAppListeners.add(fn);
          return () => diagAppListeners.delete(fn);
        },
        notifyAuthCleared(sourceId?: number) {
          for (const fn of diagAuthListeners) fn(sourceId);
        },
        subscribeAuthCleared(fn: (src?: number) => void) {
          diagAuthListeners.add(fn);
          return () => diagAuthListeners.delete(fn);
        },
        dispose: vi.fn(),
      };

      const builtMenus: Array<unknown[]> = [];
      let menuAppearanceClick:
        | ((item: unknown, focused: unknown) => void)
        | undefined;
      const menuApi = {
        buildFromTemplate(template: unknown[]) {
          builtMenus.push(template);
          const viewMenu = template.find(
            (x) => (x as { label?: string }).label === "View",
          ) as
            | {
                submenu?: Array<{
                  label?: string;
                  click?: (i: unknown, w: unknown) => void;
                }>;
              }
            | undefined;
          menuAppearanceClick = viewMenu?.submenu?.find(
            (x) => x.label === "Toggle appearance",
          )?.click;
          return { template };
        },
        setApplicationMenu() {},
      };

      const chosenDialogOptions: unknown[] = [];
      const runtime = createDesktopNativeRuntime({
        app: appStub,
        appName: "Todo",
        clipboard: {
          availableFormats: () => ["image/png"],
          readBuffer: () => Uint8Array.from([137, 80, 78, 71]),
        },
        dialog: {
          async showOpenDialog(options) {
            chosenDialogOptions.push(options);
            return { canceled: false, filePaths: ["/tmp/a.txt", "/tmp/b.md"] };
          },
        },
        menuApi: menuApi as never,
        platform: "darwin",
        entry,
        preload: join(appDir, "preload.cjs"),
        userData,
        scratch: false,
        writeText: (text) => writtenClipboard.push(text),
        mainWindow: mainWin as never,
        setMainCompact: (next) => {
          compactState = next;
        },
        createWindow: () => fakeDesktopWindow(3, entry) as never,
        onChildWindowCreated() {},
        diagnosticsWindow: diagnosticsHost,
        notifications: { dispose: vi.fn() },
      });

      const wc = fakeWebContents(10, entry);
      installBridge({
        contents: wc.contents as never,
        policy,
        transport: {
          current: () => undefined,
          http: {
            open: async () => {
              throw new Error("unused");
            },
            read: async () => null,
            cancel: () => {},
            close: () => {},
          },
        } as never,
        credentials: memoryCredentials(),
        copyText: (v) => writtenClipboard.push(v),
        setCompact: runtime.setCompact,
        observe: () => {},
        diagnostics: diagnosticsHost,
        native: runtime.native,
      });

      // State round-trip + SessionStatePersistence hydration
      const snap = profileSnapshotFromBootstrap(makeBootstrap());
      const stateBridge = {
        getInitialSnapshot: (pid: string) =>
          wc.invoke(channels.stateGetInitialSnapshot, pid) as never,
        saveSnapshot: (pid: string, cursorState: unknown) =>
          wc.invoke(channels.stateSaveSnapshot, {
            profileId: pid,
            cursorState,
          }) as never,
        getQuickAddDraft: (pid: string) =>
          wc.invoke(channels.stateGetQuickAddDraft, pid) as never,
        setQuickAddDraft: (pid: string, draft: string) =>
          wc.invoke(channels.stateSetQuickAddDraft, {
            profileId: pid,
            draft,
          }) as never,
        clearProfile: (pid: string) =>
          wc.invoke(channels.stateClearProfile, pid) as never,
        getLastProfileId: () =>
          wc.invoke(channels.stateGetLastProfileId) as never,
        setLastProfileId: (pid: string | null) =>
          wc.invoke(channels.stateSetLastProfileId, pid) as never,
        setEditorDraft: (pid: string, draft: unknown) =>
          wc.invoke(channels.stateSetEditorDraft, {
            profileId: pid,
            draft,
          }) as never,
        clearEditorDraft: (pid: string, taskId: string) =>
          wc.invoke(channels.stateClearEditorDraft, {
            profileId: pid,
            taskId,
          }) as never,
        getDraftSummaries: () =>
          wc.invoke(channels.stateGetDraftSummaries) as never,
      };
      const persistence = createSessionStatePersistence({
        state: stateBridge,
      } as unknown as DesktopBridge);
      persistence.scheduleSave(snap);
      persistence.flushPending();
      await Promise.resolve();
      const loaded = await persistence.loadInitialSnapshot(snap.profile_id);
      expect(loaded?.cursor).toBe("c-wave7");
      expect(loaded?.tasks.get(Task.fields.id.make("task-glue-1"))?.title).toBe(
        "Wire Wave 7",
      );
      await stateBridge.setLastProfileId("work");
      expect(await stateBridge.getLastProfileId()).toBe("work");
      await stateBridge.setEditorDraft("home", {
        taskId: "t-glue",
        title: "Glue draft",
        updatedAt: "2026-11-30T10:00:00Z",
      });
      expect(await stateBridge.getDraftSummaries()).toEqual([
        {
          profileId: "home",
          hasQuickAddDraft: false,
          editorDraftCount: 1,
          editorDrafts: [
            {
              taskId: "t-glue",
              title: "Glue draft",
              updatedAt: "2026-11-30T10:00:00Z",
            },
          ],
        },
      ]);
      await stateBridge.clearEditorDraft("home", "t-glue");
      expect(await stateBridge.getDraftSummaries()).toEqual([]);

      // Invalid prototype key and untrusted frame refusal
      await expect(
        wc.invoke(channels.stateGetInitialSnapshot, "__proto__"),
      ).rejects.toThrow();
      await expect(
        wc.invoke(channels.stateSetLastProfileId, "__proto__"),
      ).rejects.toThrow();
      await expect(
        wc.invoke(channels.stateSetEditorDraft, {
          profileId: "work",
          draft: {
            taskId: "__proto__",
            title: "Bad",
            updatedAt: "2026-11-30T10:00:00Z",
          },
        }),
      ).rejects.toThrow();
      await expect(
        wc.invoke(channels.stateGetQuickAddDraft, "work", {
          url: "https://untrusted.invalid/",
        }),
      ).rejects.toThrow();
      await expect(
        wc.invoke(channels.stateGetDraftSummaries, undefined, {
          url: "https://untrusted.invalid/",
        }),
      ).rejects.toThrow();

      // Clipboard & sanitized file chooser
      await wc.invoke(channels.clipboardCopyTaskId, "task-glue-1");
      await wc.invoke(channels.clipboardCopyMermaid, "flowchart TD\nA-->B");
      expect(writtenClipboard).toEqual(["task-glue-1", "flowchart TD\nA-->B"]);
      expect(await wc.invoke(channels.clipboardReadImage)).toMatchObject({
        mimeType: "image/png",
        fileName: "clipboard-image.png",
      });
      await expect(
        wc.invoke(channels.fileChooserChooseFiles, {
          title: "Pick attachments",
          defaultPath: "/etc/passwd",
        }),
      ).resolves.toEqual(["/tmp/a.txt", "/tmp/b.md"]);
      expect(chosenDialogOptions[0]).toEqual({
        title: "Pick attachments",
        buttonLabel: "Attach",
        properties: ["openFile", "multiSelections"],
      });

      // Set compact syncs app menu + compactState
      await wc.invoke(channels.setCompact, true);
      expect(compactState).toBe(true);
      expect(runtime.appMenu.getCompact()).toBe(true);

      // Appearance toggle ignores focused Diagnostics window, targets Main otherwise
      menuAppearanceClick?.({}, diagWin);
      expect(mainWin.sent).toEqual([]);
      menuAppearanceClick?.({}, mainWin);
      expect(mainWin.sent).toEqual([
        { channel: channels.menuToggleAppearance, args: [] },
      ]);

      // Cross-window appearance sync without recursion & tray handoff
      await wc.invoke(channels.settingsAppearanceSet, "dark");
      expect(diagAppearance).toBe("dark");
      expect(runtime.trayComposer.getAppearance()).toBe("dark");
      await runtime.trayComposer.handoffToMain("task-glue-1", "work");
      expect(mainWin.sent[1]).toEqual({
        channel: channels.trayMainSelectTask,
        args: [{ taskId: "task-glue-1", profileId: "work" }],
      });

      // Lifecycle hides main window on close in non-scratch mode & dispose is idempotent
      mainWin.show();
      mainWin.close();
      expect(mainWin.isVisible()).toBe(false);
      expect(mainWin.isDestroyed()).toBe(false);
      runtime.dispose();
      runtime.dispose();
    } finally {
      scratch.remove();
    }
  });
});
