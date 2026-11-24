import { expect, it } from "@effect/vitest";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { editTask } from "../tasks/commands.ts";
import { fixtureTask } from "../tasks/task-fixture.ts";
import { createDesktopSession } from "./session.ts";

const encoder = new TextEncoder();

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

it("flips canWrite/reconnecting and blocks intents when ProfileSync hits EOF and server_required offline, then restores on reconnect", async () => {
  const task = fixtureTask({});
  const now = "2026-11-21T00:00:00Z";
  const catalog = {
    profile: {
      id: task.profile_id,
      name: "Work",
      created_at: now,
      updated_at: now,
    },
    projects: [],
    tags: [],
    counts: { all: 1, today: 0, overdue: 0, scheduled: 0, inbox: 1 },
    views: {
      all: [
        { name: "P1", task_ids: [task.id] },
        { name: "P2", task_ids: [] },
        { name: "P3", task_ids: [] },
        { name: "P4", task_ids: [] },
      ],
      today: [
        { name: "Overdue", task_ids: [] },
        { name: "Due today", task_ids: [] },
        { name: "Scheduled today", task_ids: [] },
      ],
      overdue: [{ name: "Overdue", task_ids: [] }],
      scheduled: [{ name: "Scheduled", task_ids: [] }],
      inbox: [{ name: "Inbox", task_ids: [task.id] }],
    },
    dependency_order: [task.id],
    lightest_first: [task.id],
  };
  const viewClock = { now, day: "2026-11-24", time_zone: "UTC" };
  const bootstrapFrame = `event: bootstrap\r\nid: cut.1\r\ndata: ${JSON.stringify(
    {
      kind: "bootstrap",
      profile_id: task.profile_id,
      cursor: "cut.1",
      through: { generation: "initial", seq: 1 },
      view_clock: viewClock,
      tasks: [task],
      dependencies: [],
      graph: [
        {
          task_id: task.id,
          ready: true,
          blocked: false,
          open_blocker_count: 0,
          remaining_energy: { energy: 4, unweighted: 1 },
        },
      ],
      catalog,
      series: [],
    },
  )}\r\n\r\n`;
  const patchFrame = `event: patch\r\nid: cut.2\r\ndata: ${JSON.stringify({
    kind: "patch",
    profile_id: task.profile_id,
    cursor: "cut.2",
    predecessor: "cut.1",
    through: { generation: "initial", seq: 2 },
    view_clock: viewClock,
    tasks: { upserted: [], removed: [] },
    dependencies: { added: [], removed: [] },
    graph: { upserted: [], removed: [] },
  })}\r\n\r\n`;
  const profilesBody = JSON.stringify([
    {
      id: task.profile_id,
      name: "Work",
      created_at: now,
      updated_at: now,
      open_task_count: 1,
      inbox_task_count: 0,
    },
  ]);

  type StreamState = {
    chunks: Uint8Array<ArrayBuffer>[];
    closed: boolean;
    wake?: () => void;
  };
  const streams = new Map<string, StreamState>();
  let patchAttempt = 0;
  let triggerEof: (() => void) | undefined;
  const attempt2Started = deferred<void>();
  const attempt2Gate = deferred<void>();

  const bridge: DesktopBridge = {
    endpoint: async () => ({
      origin: "http://127.0.0.1:19999",
      pin: "pin-1",
    }),
    credential: {
      read: async () => "ses_fixture",
      store: async () => {},
      clear: async () => {},
    },
    copyText: async () => {},
    setCompact: async () => {},
    http: {
      async open(req) {
        if (req.path === "/profiles" || req.path.startsWith("/profiles?")) {
          streams.set(req.id, {
            chunks: [encoder.encode(profilesBody)],
            closed: true,
          });
          return {
            kind: "response",
            status: 200,
            statusText: "OK",
            headers: [
              ["content-type", "application/json"],
              ["X-Todo-Contract-Major", "1"],
            ],
            streaming: true,
          };
        }
        if (req.path.startsWith(`/profiles/${task.profile_id}/patches`)) {
          patchAttempt += 1;
          if (patchAttempt === 1) {
            const state: StreamState = {
              chunks: [encoder.encode(bootstrapFrame)],
              closed: false,
            };
            triggerEof = () => {
              state.closed = true;
              state.wake?.();
              state.wake = undefined;
            };
            streams.set(req.id, state);
            return {
              kind: "response",
              status: 200,
              statusText: "OK",
              headers: [
                ["content-type", "text/event-stream; charset=utf-8"],
                ["X-Todo-Contract-Major", "1"],
              ],
              streaming: true,
            };
          }
          if (patchAttempt === 2) {
            attempt2Started.resolve();
            await attempt2Gate.promise;
            return { kind: "failed" };
          }
          streams.set(req.id, {
            chunks: [encoder.encode(patchFrame)],
            closed: false,
          });
          return {
            kind: "response",
            status: 200,
            statusText: "OK",
            headers: [
              ["content-type", "text/event-stream; charset=utf-8"],
              ["X-Todo-Contract-Major", "1"],
            ],
            streaming: true,
          };
        }
        return { kind: "failed" };
      },
      async read(exchange) {
        const state = streams.get(exchange.id);
        if (!state) return null;
        while (state.chunks.length === 0) {
          if (state.closed) return null;
          await new Promise<void>((res) => {
            state.wake = res;
          });
        }
        return state.chunks.shift() ?? null;
      },
      async cancel(exchange) {
        const state = streams.get(exchange.id);
        if (!state) return;
        state.closed = true;
        state.wake?.();
        state.wake = undefined;
      },
    },
  };

  const session = createDesktopSession(bridge);
  const waitForView = (
    pred: (v: ReturnType<typeof session.getView>) => boolean,
  ) => {
    const current = session.getView();
    if (pred(current)) return Promise.resolve(current);
    return new Promise<ReturnType<typeof session.getView>>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          off();
          reject(
            new Error(
              `Timed out waiting for view; kind=${session.getView().kind}`,
            ),
          );
        }, 2000);
        const off = session.subscribe(() => {
          const next = session.getView();
          if (pred(next)) {
            clearTimeout(timer);
            off();
            resolve(next);
          }
        });
      },
    );
  };

  try {
    void session.restore();
    const initial = await waitForView(
      (v) => v.kind === "profile" && v.canWrite,
    );
    expect(initial).toMatchObject({
      kind: "profile",
      canWrite: true,
      reconnecting: false,
    });

    // Clean EOF -> reconnecting: true, canWrite: false
    triggerEof?.();
    await attempt2Started.promise;
    const reconnectingView = await waitForView(
      (v) => v.kind === "profile" && v.reconnecting,
    );
    expect(reconnectingView).toMatchObject({
      kind: "profile",
      canWrite: false,
      reconnecting: true,
    });

    // server_required -> offline (reconnecting: false, canWrite: false), writes fenced
    attempt2Gate.resolve();
    const offlineView = await waitForView(
      (v) => v.kind === "profile" && !v.reconnecting && !v.canWrite,
    );
    expect(offlineView).toMatchObject({
      kind: "profile",
      canWrite: false,
      reconnecting: false,
    });
    expect(
      session.submitTaskIntent(
        task.profile_id,
        editTask(task, { ...task, title: "Offline edit" }, task.version),
      ),
    ).toBeUndefined();

    // Recovery bootstrap -> canWrite: true, reconnecting: false
    const recovered = await waitForView(
      (v) => v.kind === "profile" && v.canWrite && !v.reconnecting,
    );
    expect(recovered).toMatchObject({
      kind: "profile",
      canWrite: true,
      reconnecting: false,
    });
  } finally {
    session.close();
  }
});
