import { expect, it } from "@effect/vitest";
import { type ConnectionState, createClient } from "../src/index.ts";
import { bootstrap, event, patch, patchProfile } from "./patch-wires.ts";

const encoder = new TextEncoder();

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function sseResponse(payload: string, onReady?: (close: () => void) => void) {
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      const close = () => {
        if (closed) return;
        closed = true;
        controller.close();
      };
      onReady?.(close);
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Todo-Contract-Major": "1",
    },
  });
}

async function waitUntil(predicate: () => boolean) {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("Timed out waiting for condition");
}

it("tracks connected -> reconnecting (EOF) -> offline (server_required) -> connected transitions without polling or polluting subscribe()", async () => {
  const attempt2Gate = deferred<void>();
  const attempt2Started = deferred<void>();
  const attempt3Started = deferred<void>();
  let closeStream1: (() => void) | undefined;
  let attempt = 0;

  const client = createClient({
    baseUrl: "http://fixture.invalid",
    http: async () => {
      attempt += 1;
      if (attempt === 1) {
        return sseResponse(
          event("bootstrap", bootstrap, "cut.a+/="),
          (close) => {
            closeStream1 = close;
          },
        );
      }
      if (attempt === 2) {
        attempt2Started.resolve();
        await attempt2Gate.promise;
        throw new Error("Connection refused");
      }
      attempt3Started.resolve();
      return sseResponse(event("patch", patch, "cut.b+/="));
    },
  });

  const sync = client.syncProfile(
    { profile: patchProfile, credential: null },
    { reconnectDelayMs: 10 },
  );
  const connectionStates: ConnectionState[] = [];
  const snapshotObs: Array<string | null> = [];
  const offConn = sync.subscribeConnection(() => {
    connectionStates.push(sync.getConnectionState());
  });
  const offStore = sync.subscribe(() => {
    snapshotObs.push(sync.getSnapshot()?.cursor ?? null);
  });

  try {
    await waitUntil(() => sync.getSnapshot()?.cursor === "cut.a+/=");
    expect(sync.getConnectionState()).toBe("connected");
    expect(connectionStates).toEqual([]);
    const obsCountAfterBootstrap = snapshotObs.length;

    closeStream1?.();
    await attempt2Started.promise;
    expect(sync.getConnectionState()).toBe("reconnecting");
    expect(connectionStates).toEqual(["reconnecting"]);
    expect(snapshotObs.length).toBe(obsCountAfterBootstrap);

    attempt2Gate.resolve();
    await attempt3Started.promise;
    expect(sync.getConnectionState()).toBe("offline");
    expect(connectionStates).toEqual(["reconnecting", "offline"]);
    expect(sync.getSnapshot()?.cursor).toBe("cut.a+/=");
    expect(snapshotObs.length).toBe(obsCountAfterBootstrap);

    await waitUntil(() => sync.getConnectionState() === "connected");
    expect(connectionStates).toEqual(["reconnecting", "offline", "connected"]);
    expect(sync.getSnapshot()?.cursor).toBe("cut.b+/=");
  } finally {
    offConn();
    offStore();
    sync.stop();
    await sync.done.catch(() => {});
  }
});

it("is connected again when a resumed stream opens, before any Patch follows", async () => {
  let closeStream: (() => void) | undefined;
  const cursors: Array<string | null> = [];
  const client = createClient({
    baseUrl: "http://fixture.invalid",
    http: async (request) => {
      cursors.push(request.headers.get("last-event-id"));
      return sseResponse(
        cursors.length === 1
          ? event("bootstrap", bootstrap, "cut.a+/=")
          : ":\n\n",
        (close) => {
          closeStream = close;
        },
      );
    },
  });
  const sync = client.syncProfile(
    { profile: patchProfile, credential: null },
    { reconnectDelayMs: 1 },
  );
  const states: ConnectionState[] = [];
  sync.subscribeConnection(() => states.push(sync.getConnectionState()));
  try {
    await waitUntil(() => sync.getSnapshot() !== null);
    for (const opened of [2, 3]) {
      closeStream?.();
      await waitUntil(
        () => cursors.length === opened && states.at(-1) === "connected",
      );
    }
    expect(states).toEqual([
      "reconnecting",
      "connected",
      "reconnecting",
      "connected",
    ]);
    expect(cursors).toEqual([null, "cut.a+/=", "cut.a+/="]);
  } finally {
    sync.stop();
    await sync.done.catch(() => {});
  }
});
