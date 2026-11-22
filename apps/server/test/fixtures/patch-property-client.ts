import assert from "node:assert/strict";
import {
  createClient,
  dependencyKey,
  type HttpHost,
  type ProfileSnapshot,
  type SpanObserver,
} from "@todo/client-core";
import { Bootstrap, Patch } from "@todo/contract";
import { Schema } from "effect";
import { type ScratchFeed, work } from "./feed-store.ts";
import { type Frame, streamReader } from "./feed-wire.ts";

type FixtureHttp = {
  response: (
    kind: "patches",
    credential: string,
    headers?: Record<string, string>,
    profile?: typeof work,
    signal?: AbortSignal,
  ) => Promise<Response>;
};

const decodeBootstrap = Schema.decodeUnknownSync(Bootstrap);
const decodePatch = Schema.decodeUnknownSync(Patch);

export function actualPatch(frame: Frame) {
  assert.equal(frame.event, "patch");
  const value = decodePatch(JSON.parse(frame.data));
  assert.equal(frame.id, value.cursor);
  return value;
}

export async function fullCut(
  http: FixtureHttp,
  credential: string,
  signal = AbortSignal.timeout(6000),
  profile = work,
) {
  const reader = streamReader(
    await http.response("patches", credential, {}, profile, signal),
  );
  try {
    const frame = await reader.frame();
    assert.equal(frame.event, "bootstrap");
    const value = decodeBootstrap(JSON.parse(frame.data));
    assert.equal(frame.id, value.cursor);
    return { wire: frame.raw, value };
  } finally {
    await reader.cancel();
  }
}

export function frameResponse(...wire: readonly string[]) {
  return new Response(wire.join(""), {
    headers: {
      "content-type": "text/event-stream",
      "x-todo-contract-major": "1",
    },
  });
}

export function routeRequest(http: FixtureHttp, request: Request) {
  assert.equal(new URL(request.url).pathname, "/profiles/work/patches");
  const authorization = request.headers.get("authorization");
  assert(typeof authorization === "string");
  assert(authorization.startsWith("Bearer "));
  const cursor = request.headers.get("last-event-id");
  return http.response(
    "patches",
    authorization.slice(7),
    cursor === null ? {} : { "last-event-id": cursor },
    work,
    request.signal,
  );
}

export function publicReader({
  http,
  credential,
  profile = work,
  baseUrl = "http://127.0.0.1",
  observe,
  onCredentialRejected,
}: {
  http?: HttpHost;
  credential: ScratchFeed["credential"];
  profile?: typeof work;
  baseUrl?: string;
  observe?: SpanObserver;
  onCredentialRejected?: () => void;
}) {
  const client = createClient({
    baseUrl,
    ...(http && { http }),
    ...(observe && { observe }),
  });
  const sync = client.syncProfile(
    { profile, credential },
    {
      reconnectDelayMs: 0,
      ...(onCredentialRejected && { onCredentialRejected }),
    },
  );
  const publications: (ProfileSnapshot | null)[] = [];
  const unrecord = sync.subscribe(() => publications.push(sync.getSnapshot()));

  async function waitFor(result: () => boolean, label: string) {
    const ready = Promise.withResolvers<void>();
    const check = () => {
      if (result()) ready.resolve();
    };
    const unsubscribe = sync.subscribe(check);
    const timer = setTimeout(() => ready.reject(new Error(label)), 6000);
    check();
    try {
      await Promise.race([
        ready.promise,
        sync.done.then(() => {
          throw new Error(label);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      unsubscribe();
    }
  }

  return {
    sync,
    publications,
    waitFor,
    async stop() {
      unrecord();
      sync.stop();
      await sync.done;
    },
  };
}

export function compareCut(
  observed: ProfileSnapshot | null | undefined,
  expected: Bootstrap,
  witness: string,
) {
  assert(observed, witness);
  function compareRows<Key extends string, Row>(
    label: string,
    actual: ReadonlyMap<Key, Row>,
    rows: readonly Row[],
    key: (row: Row) => Key,
  ) {
    assert.deepEqual(
      [...actual.keys()].sort(),
      rows.map(key).sort(),
      `${witness} ${label} identities`,
    );
    for (const row of rows)
      assert.deepEqual(
        actual.get(key(row)),
        row,
        `${witness} ${label} ${key(row)}`,
      );
  }
  compareRows("Task", observed.tasks, expected.tasks, (row) => row.id);
  compareRows(
    "Dependency",
    observed.dependencies,
    expected.dependencies,
    (edge) => JSON.stringify([edge.dependent_id, edge.blocker_id]),
  );
  compareRows("graph", observed.graph, expected.graph, (row) => row.task_id);
  for (const edge of expected.dependencies)
    assert.deepEqual(
      observed.dependencies.get(dependencyKey(edge)),
      edge,
      witness,
    );
  assert.deepEqual(observed.catalog, expected.catalog, `${witness} Catalog`);
  assert.equal(observed.profile_id, expected.profile_id, `${witness} Profile`);
  assert.deepEqual(
    observed.view_clock,
    expected.view_clock,
    `${witness} clock`,
  );
  assert.deepEqual(observed.through, expected.through, `${witness} through`);
  assert.equal(observed.cursor, expected.cursor, `${witness} Cursor`);
}
