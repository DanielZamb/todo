import {
  Bootstrap,
  Patch,
  type ResetReason,
  type SeriesRule,
  Task,
  ViewClock,
} from "@todo/contract";
import { DependencyEdge, Profile, type ProfileId } from "@todo/domain";
import { Schema } from "effect";
import { deriveProfile } from "../../sync/src/projection/derive.ts";
import {
  type ClientOptions,
  createClient,
  type HttpHost,
  type ProfileSnapshot,
  type ProfileSync,
  type ProfileSyncOptions,
} from "../src/index.ts";
import { latch } from "./latch.ts";
import { event } from "./patch-wires.ts";

export const now = "2026-11-21T12:00:00Z";
export const work = profile("work");
export const home = profile("home");
export const beforeClock = Schema.decodeUnknownSync(ViewClock)({
  now,
  day: "2026-11-21",
  time_zone: "UTC",
});
export const nextClock = Schema.decodeUnknownSync(ViewClock)({
  now: "2026-11-22T00:00:00Z",
  day: "2026-11-22",
  time_zone: "UTC",
});
export const oldCursor = "old/+._opaque=";
export const newCursor = "continued/+._opaque=";

function profile(id: string) {
  return Schema.decodeUnknownSync(Profile)({
    id,
    name: id,
    created_at: now,
    updated_at: now,
  });
}

export function task(
  id: string,
  profile_id: ProfileId = work.id,
  fields: Partial<Task> = {},
) {
  return Schema.decodeUnknownSync(Task)({
    id,
    profile_id,
    title: id,
    description: null,
    project_id: null,
    priority: "P2",
    scheduled_at: null,
    due_at: { kind: "date", date: "2026-11-22" },
    energy: 2,
    estimate_min: null,
    source: "manual",
    tags: [],
    version: 1,
    status: "open",
    occurrence: null,
    created_at: now,
    updated_at: now,
    completed_at: null,
    deleted_at: null,
    ...fields,
  });
}

export function edge(dependent_id: string, blocker_id: string) {
  return Schema.decodeUnknownSync(DependencyEdge)({
    dependent_id,
    blocker_id,
    profile_id: work.id,
  });
}

export function full({
  tasks = [task("old")],
  dependencies = [],
  profile = work,
  cursor = oldCursor,
  generation = "initial",
  seq = 7,
  view_clock = beforeClock,
  series = [],
}: Partial<{
  tasks: readonly Task[];
  dependencies: readonly DependencyEdge[];
  profile: Profile;
  cursor: string;
  generation: string;
  seq: number;
  view_clock: ViewClock;
  series: readonly SeriesRule[];
}> = {}) {
  const projection = deriveProfile({
    profile,
    tasks,
    dependencies,
    view_clock,
    projects: [],
    tags: [],
    series,
  });
  return Schema.decodeUnknownSync(Bootstrap)({
    kind: "bootstrap",
    ...projection,
    cursor,
    through: { generation, seq },
  });
}

export const emptyChanges = {
  tasks: { upserted: [], removed: [] },
  dependencies: { added: [], removed: [] },
  graph: { upserted: [], removed: [] },
};

export function delta(fields: object = {}) {
  return Schema.decodeUnknownSync(Patch)({
    kind: "patch",
    profile_id: work.id,
    cursor: newCursor,
    predecessor: oldCursor,
    through: { generation: "initial", seq: 8 },
    view_clock: beforeClock,
    ...emptyChanges,
    ...fields,
  });
}

export function frame(envelope: Bootstrap | Patch) {
  return event(envelope.kind, envelope, envelope.cursor);
}

export function reset(reason: ResetReason) {
  return event("reset", { kind: "reset", reason });
}

export const headers = {
  "Content-Type": "text/event-stream",
  "X-Todo-Contract-Major": "1",
};
const encoder = new TextEncoder();
export const feed =
  (...frames: readonly string[]) =>
  () =>
    new Response(frames.join(""), { headers });

export function openFeed(...initialFrames: readonly string[]) {
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(active) {
      controller = active;
      for (const initial of initialFrames) send(initial);
    },
    cancel() {
      cancelled = true;
    },
  });
  function send(payload: string) {
    controller.enqueue(encoder.encode(payload));
  }
  return {
    respond: () => new Response(stream, { headers }),
    send,
    end: () => controller.close(),
    get cancelled() {
      return cancelled;
    },
  };
}

export const refuse = (status: number, data: unknown) => () =>
  Response.json(data, { status, headers: { "X-Todo-Contract-Major": "1" } });

export const notFound = refuse(404, {
  code: "not_found",
  message: "No such Profile",
  generated_at: now,
  exit_code: 3,
  exit_meaning: "not found or auth missing",
});
export const unauthorized = refuse(401, {
  _tag: "Unauthorized",
  message: "Session expired",
  exit_code: 3,
  exit_meaning: "not found or auth missing",
});

export type Check = (actual: unknown, expected: unknown) => void;
type Step = (request: Request) => Response | Promise<Response>;
export type BindHost = (
  host: HttpHost,
) => Pick<ClientOptions, "baseUrl" | "http">;
export type SyncCase = (check: Check, bind?: BindHost) => Promise<void>;

export function setup(
  steps: readonly Step[],
  options: ProfileSyncOptions = {},
  bind: BindHost = (http) => ({ baseUrl: "http://fixture.invalid", http }),
  observe?: ClientOptions["observe"],
  observeRequest?: ClientOptions["observeRequest"],
) {
  const requests: (readonly [string, string, string | null, string | null])[] =
    [];
  const host: HttpHost = async (request) => {
    const step = steps[requests.length];
    requests.push([
      request.method,
      new URL(request.url).pathname,
      request.headers.get("Last-Event-ID"),
      request.headers.get("Authorization"),
    ]);
    return step ? step(request) : new Response(null, { status: 418, headers });
  };
  const client = createClient({
    ...bind(host),
    ...(observe === undefined ? {} : { observe }),
    ...(observeRequest === undefined ? {} : { observeRequest }),
  });
  const sync = client.syncProfile(
    { profile: work.id, credential: "surviving-session" },
    { reconnectDelayMs: 0, ...options },
  );
  const observations: (ProfileSnapshot | null)[] = [];
  sync.subscribe(() => observations.push(sync.getSnapshot()));
  return { client, sync, requests, observations };
}

export function snapshotAt(sync: ProfileSync, cursor: string) {
  return snapshotWhen(sync, (current) => current.cursor === cursor);
}

export function snapshotWhen(
  sync: ProfileSync,
  accept: (snapshot: ProfileSnapshot) => boolean,
) {
  const reached = latch<ProfileSnapshot>();
  function inspect() {
    const current = sync.getSnapshot();
    if (current && accept(current)) reached.resolve(current);
  }
  const unsubscribe = sync.subscribe(inspect);
  inspect();
  return Promise.race([
    reached.promise,
    sync.done.then(() => {
      throw new Error("Sync stopped before the expected snapshot");
    }),
  ]).finally(unsubscribe);
}

export async function failure(sync: ProfileSync) {
  try {
    await sync.done;
    return null;
  } catch (error) {
    if (typeof error === "object" && error !== null) {
      if ("code" in error) return error.code;
      if ("status" in error) return error.status;
    }
    throw error;
  }
}

export function patchRequest(cursor: string | null = null, profile = "work") {
  return [
    "GET",
    `/profiles/${profile}/patches`,
    cursor,
    "Bearer surviving-session",
  ];
}
