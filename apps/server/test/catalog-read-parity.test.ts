import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CatalogReply,
  type CatalogTask,
  CONTRACT_MAJOR_HEADER,
  type ProfileSummary,
  type ProjectSummary,
  type TagSummary,
} from "@todo/contract";
import {
  CalendarDate,
  Instant,
  ProfileId,
  ProjectId,
  SeriesId,
  TagId,
  type Task,
  TaskId,
  Version,
} from "@todo/domain";
import { vi } from "vitest";

vi.mock("@todo/contract/openapi.json", () => ({
  default: readFileSync(
    new URL("../../../packages/contract/openapi.json", import.meta.url),
    "utf8",
  ),
}));

vi.mock("../../../packages/store/src/sqlite/engine.ts", () => ({
  engineSidecarName: "libtodo-sqlite3.dylib",
  loadPackagedEngine: () =>
    Object.freeze({
      version: "3.51.0",
      sourceId: "lease-free-bun-sqlite-mock",
    }),
}));

vi.mock("../../../packages/store/src/sqlite/snapshot.ts", async () => {
  const { copyStagedSnapshotLeaseFree } = await import(
    "../../../packages/store/test/fixtures/lease-free-snapshot.ts"
  );
  return { copyStagedSnapshot: copyStagedSnapshotLeaseFree };
});

import type { SpanSample } from "@todo/profiler";
import {
  createAuthority,
  FeedWake,
  initializeOwnerAndProfile,
  openStore,
} from "@todo/store";
import { Effect, Schema } from "effect";
import { HttpServerResponse } from "effect/http";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import {
  type CatalogSerializeContext,
  serializeCatalogReply,
} from "../src/http/catalog-read.ts";
import { webHandler } from "../src/http/router.ts";
import { httpSpans } from "../src/http/tracing.ts";

const strict = { onExcessProperty: "error" } as const;
const decodeCatalog = Schema.decodeUnknownSync(CatalogReply, strict);
const encodeCatalog = Schema.encodeUnknownSync(CatalogReply);

const nowIso = Instant.make("2099-06-01T12:00:00Z");
const day = CalendarDate.make("2099-06-01");
const work = ProfileId.make("work");

describe("Track B Server serializeCatalogReply and catalogHandler HTTP parity", () => {
  it("matches Schema.encodeUnknownSync/decodeUnknownSync verbatim across unchanged, empty, reordered tags, and computed Task fields", () => {
    const unchanged: typeof CatalogReply.Type = {
      unchanged: true,
      position: { generation: "initial", seq: 42 },
      day,
      stamp: "abc123",
    };
    const unchangedJson = serializeCatalogReply(unchanged);
    expect(decodeCatalog(JSON.parse(unchangedJson))).toEqual(unchanged);

    const tagZ = TagId.make("tag-z");
    const tagA = TagId.make("tag-a");
    const projId = ProjectId.make("proj-1");

    const baseTask = (id: string, overrides: Partial<Task> = {}): Task => ({
      id: TaskId.make(id),
      profile_id: work,
      title: `Task ${id}`,
      description: `Large "quoted"\nbackslash \\ and unicode 日本語 ${"b".repeat(1000)}`,
      project_id: null,
      priority: "P2",
      scheduled_at: null,
      due_at: null,
      energy: 2,
      estimate_min: 15,
      source: "manual",
      tags: [],
      version: Version.make(1),
      status: "open",
      occurrence: null,
      created_at: nowIso,
      updated_at: nowIso,
      completed_at: null,
      deleted_at: null,
      ...overrides,
    });

    const stored1 = baseTask("t-reordered", {
      project_id: projId,
      tags: [tagZ, tagA], // stored order differs from sorted [tagA, tagZ]
      external_id: "ext-123",
      legacy_series_detached: true,
    });
    const stored2 = baseTask("t-spliced", {
      tags: [tagA],
      occurrence: {
        id: "occ-1" as NonNullable<Task["occurrence"]>["id"],
        series_id: SeriesId.make("ser-1"),
        date: day,
      },
      attachments: [
        {
          id: "att-1" as NonNullable<Task["attachments"]>[number]["id"],
          kind: "link",
          url: "https://example.invalid/spec",
          added_at: nowIso,
        },
      ],
    });
    const stored3 = baseTask("t-plain", { description: null });

    const out1: CatalogTask = {
      ...stored1,
      tags: [tagA, tagZ], // sorted by selectCatalog
      depends_on: [stored2.id],
      blocks: [],
      ready: false,
      blocked: true,
      remaining_energy: { energy: 4, unweighted: 0 },
      open_blocker_count: 1,
      search_matches: [{ field: "title", start: 0, end: 4 }],
    };
    const out2: CatalogTask = {
      ...stored2,
      depends_on: [],
      blocks: [stored1.id],
      ready: true,
      blocked: false,
      remaining_energy: { energy: 2, unweighted: 0 },
      open_blocker_count: 0,
    };
    const out3: CatalogTask = { ...stored3 };

    const profiles: readonly (typeof ProfileSummary.Type)[] = [
      {
        id: work,
        name: "work",
        created_at: nowIso,
        updated_at: nowIso,
        open_task_count: 3,
        inbox_task_count: 3,
        visible_task_count: 3,
      },
    ];
    const projects: readonly ProjectSummary[] = [
      {
        id: projId,
        profile_id: work,
        name: "Proj",
        created_at: nowIso,
        updated_at: nowIso,
        open_task_count: 1,
      },
    ];
    const tags: readonly TagSummary[] = [
      { id: tagA, profile_id: work, name: "alpha", open_task_count: 2 },
      { id: tagZ, profile_id: work, name: "zeta", open_task_count: 1 },
    ];

    const emptyReply: typeof CatalogReply.Type = {
      unchanged: false,
      position: { generation: "initial", seq: 1 },
      day,
      stamp: "s0",
      now: nowIso,
      profiles,
      projects: [],
      tags: [],
      counts: { all: 0, today: 0, overdue: 0, scheduled: 0, inbox: 0 },
      view: { name: "all", groups: [] },
      tasks: [],
    };
    expect(
      decodeCatalog(JSON.parse(serializeCatalogReply(emptyReply))),
    ).toEqual(emptyReply);

    const changed: typeof CatalogReply.Type = {
      unchanged: false,
      position: { generation: "initial", seq: 7 },
      day,
      stamp: "stamp-hash",
      now: nowIso,
      profiles,
      projects,
      tags,
      counts: { all: 3, today: 0, overdue: 0, scheduled: 0, inbox: 3 },
      view: {
        name: "all",
        groups: [{ name: "P2", task_ids: [out1.id, out2.id, out3.id] }],
      },
      tasks: [out1, out2, out3],
    };

    const context: CatalogSerializeContext = {
      rawTaskJsonById: new Map([
        [stored1.id, JSON.stringify(stored1)],
        [stored2.id, JSON.stringify(stored2)],
        [stored3.id, JSON.stringify(stored3)],
      ]),
      tasksById: new Map([
        [stored1.id, stored1],
        [stored2.id, stored2],
        [stored3.id, stored3],
      ]),
    };

    const fastJson = serializeCatalogReply(changed, context);
    const canonicalJson = JSON.stringify(encodeCatalog(changed));
    const parsedFast = JSON.parse(fastJson);
    const parsedCanonical = JSON.parse(canonicalJson);

    expect(parsedFast).toEqual(parsedCanonical);
    expect(decodeCatalog(parsedFast)).toEqual(changed);
  });

  it("delivers exact CatalogReply, Content-Type, Server-Timing, X-Todo-Request, and Spans over port-free webHandler", async () => {
    const scratch = createScratchDirectory("srv-cat-parity-");
    try {
      const dbPath = join(scratch.path, "todo.db");
      const passphrase = "server-parity-passphrase";
      const observedSpans: SpanSample[] = [];
      const spans = httpSpans((sample) => {
        observedSpans.push(sample);
      });

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const store = yield* openStore({
              path: dbPath,
              walByteLimit: 8 * 1024 * 1024,
              observe: spans.observeStorage,
            });
            const init = yield* Effect.promise(() =>
              initializeOwnerAndProfile(store, { profile: "work", passphrase }),
            );
            if (init.kind !== "initialized") throw new Error("init failed");

            const authority = createAuthority(store, {
              now: () => Date.parse(nowIso),
              observe: spans.observe,
            });
            const signed = yield* Effect.promise(() =>
              authority.signIn(passphrase),
            );
            if (signed.kind !== "issued") throw new Error("signIn failed");
            const cred = signed.issued.credential;
            const gen = () => store.readCut(() => null).marker.generation;

            const t1 = TaskId.make("srv-1");
            const t2 = TaskId.make("srv-2");
            yield* Effect.promise(() =>
              authority.append({
                credential: cred,
                profile: work,
                generation: gen(),
                occurredAt: nowIso,
                command: {
                  kind: "CreateTask",
                  id: t1,
                  title: "Review server splice",
                  description: `Line1\n"Quoted"\\${"b".repeat(5000)}`,
                  tag_names: ["zeta", "alpha"],
                },
              }),
            );
            yield* Effect.promise(() =>
              authority.append({
                credential: cred,
                profile: work,
                generation: gen(),
                occurredAt: nowIso,
                command: {
                  kind: "CreateTask",
                  id: t2,
                  title: "Blocked review task",
                  depends_on: [t1],
                },
              }),
            );

            const feeds = {
              signal: new AbortController().signal,
              wake: new FeedWake(),
              patch: {
                codec: createCursorCodec(createSecretKey(Buffer.alloc(32, 9))),
                coverage: replayCoverage(spans.observe),
                clock: viewClock,
                observe: spans.observe,
              },
            };

            const handle = yield* webHandler({
              authority,
              store,
              spans,
              build: "test-build",
              feeds,
              allowedHosts: new Set(["127.0.0.1"]),
            });

            const queryUrl =
              "http://127.0.0.1:4311/profiles/work/catalog?now=2099-06-01T12%3A00%3A00Z&time_zone=UTC&text=review";
            observedSpans.length = 0;

            const response = yield* Effect.promise(() =>
              handle(
                new Request(queryUrl, {
                  method: "GET",
                  headers: {
                    host: "127.0.0.1:4311",
                    authorization: `Bearer ${cred}`,
                  },
                }),
              ),
            );

            expect(response.status).toBe(200);
            expect(response.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");
            expect(response.headers.get("x-todo-request")).toBeTruthy();

            const rawText = yield* Effect.promise(() => response.text());
            const body = JSON.parse(rawText);
            const decoded = decodeCatalog(body);
            if (decoded.unchanged) throw new Error("Expected changed catalog");

            // Content-Type MUST match HttpServerResponse.schemaJson verbatim
            const schemaResp =
              yield* HttpServerResponse.schemaJson(CatalogReply)(decoded);
            expect(response.headers.get("content-type")).toBe(
              schemaResp.headers["content-type"],
            );

            // Re-encoding decoded must agree with raw JSON payload
            expect(body).toEqual(
              JSON.parse(JSON.stringify(encodeCatalog(decoded))),
            );

            // Reordered tags on t1 + computed dependency fields on t1/t2 + search_matches
            const alphaTag = decoded.tags.find((t) => t.name === "alpha");
            const zetaTag = decoded.tags.find((t) => t.name === "zeta");
            const res1 = decoded.tasks.find((t) => t.id === t1);
            const res2 = decoded.tasks.find((t) => t.id === t2);
            expect(res1?.tags).toEqual([alphaTag?.id, zetaTag?.id]);
            expect(res2?.blocked).toBe(true);
            expect(res2?.depends_on).toEqual([t1]);
            expect(res2?.open_blocker_count).toBe(1);
            expect(res1?.search_matches).toEqual([
              { field: "title", start: 0, end: 6 },
            ]);

            const timing = response.headers.get("server-timing") ?? "";
            expect(timing).toContain("todo-handler");
            expect(timing).toContain("todo-auth");
            expect(timing).toContain("todo-db");
            expect(timing).toContain("todo-domain");
            expect(timing).toContain("todo-encode");

            const stages = observedSpans.map((s) => s.stage);
            for (const expectedStage of [
              "authentication",
              "database",
              "task_materialization",
              "domain",
              "graph",
              "projection",
              "search_preparation",
              "search_evaluation",
              "search_meter",
              "encoding",
              "handler",
              "entry",
            ] as const) {
              expect(stages).toContain(expectedStage);
            }
            // A Span per field made a recorded search cost ten times the search.
            expect(
              stages.filter((stage) => stage === "search_preparation"),
            ).toHaveLength(1);

            // Conditional unchanged request
            const unchangedParams = new URLSearchParams({
              known_generation: decoded.position.generation,
              known_seq: String(decoded.position.seq),
              known_day: decoded.day,
              known_stamp: decoded.stamp,
            });
            const unchangedResp = yield* Effect.promise(() =>
              handle(
                new Request(`${queryUrl}&${unchangedParams.toString()}`, {
                  method: "GET",
                  headers: {
                    host: "127.0.0.1:4311",
                    authorization: `Bearer ${cred}`,
                  },
                }),
              ),
            );
            expect(unchangedResp.status).toBe(200);
            expect(unchangedResp.headers.get("content-type")).toBe(
              "application/json",
            );
            const unchangedBody = decodeCatalog(
              yield* Effect.promise(() => unchangedResp.json()),
            );
            expect(unchangedBody.unchanged).toBe(true);
          }),
        ),
      );
    } finally {
      scratch.remove();
    }
  });
});
