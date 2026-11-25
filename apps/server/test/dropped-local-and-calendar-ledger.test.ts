import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  CatalogReply,
  CONTRACT_MAJOR_HEADER,
  PlanningView,
  TaskRead,
  TaskWrite,
} from "@todo/contract";
import { Schema } from "effect";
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

import {
  createAuthority,
  FeedWake,
  initializeOwnerAndProfile,
  openStore,
} from "@todo/store";
import { Effect } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { replayCoverage } from "../src/feed/coverage.ts";
import { createCursorCodec } from "../src/feed/cursor.ts";
import { viewClock } from "../src/feed/view-clock.ts";
import { webHandler } from "../src/http/router.ts";
import { httpSpans } from "../src/http/tracing.ts";

const decodeCatalog = Schema.decodeUnknownSync(CatalogReply, {
  onExcessProperty: "error",
});
const decodeView = Schema.decodeUnknownSync(PlanningView, {
  onExcessProperty: "error",
});
const decodeTask = Schema.decodeUnknownSync(TaskRead, {
  onExcessProperty: "error",
});
const decodeWrite = Schema.decodeUnknownSync(TaskWrite, {
  onExcessProperty: "error",
});

async function withServerHandler(
  run: (ctx: {
    readonly handle: (request: Request) => Promise<Response>;
    readonly cred: string;
  }) => Promise<void>,
) {
  const scratch = createScratchDirectory("m71-local-cal-");
  try {
    const dbPath = join(scratch.path, "todo.db");
    const passphrase = "ledger-local-calendar-passphrase";
    const spans = httpSpans(() => {});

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
          if (init.kind !== "initialized") {
            throw new Error(`init failed: ${init.kind}`);
          }
          const authority = createAuthority(store, {
            now: () => Date.parse("2026-06-01T12:00:00Z"),
            observe: spans.observe,
          });
          const signed = yield* Effect.promise(() =>
            authority.signIn(passphrase),
          );
          if (signed.kind !== "issued") {
            throw new Error(`signIn failed: ${signed.kind}`);
          }
          const feeds = {
            signal: new AbortController().signal,
            wake: new FeedWake(),
            patch: {
              codec: createCursorCodec(createSecretKey(Buffer.alloc(32, 7))),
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
          yield* Effect.promise(() =>
            run({ handle, cred: signed.issued.credential }),
          );
        }),
      ),
    );
  } finally {
    scratch.remove();
  }
}

function apiRequest(
  method: string,
  path: string,
  cred: string,
  payload?: unknown,
) {
  return new Request(`http://127.0.0.1:4311${path}`, {
    method,
    headers: {
      host: "127.0.0.1:4311",
      authorization: `Bearer ${cred}`,
      ...(payload === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
}

describe("M7-1 dropped /local/* routes and calendar-edge rulings", () => {
  it("returns 404 on POST /local/* and omits exact method/path and operationIds from GET /openapi.json", async () => {
    await withServerHandler(async ({ handle, cred }) => {
      const droppedRoutes = [
        ["/local/database-proof", "local.databaseProof"],
        ["/local/nudge", "local.nudge"],
        ["/local/commands", "local.runCommand"],
      ] as const;

      for (const [path] of droppedRoutes) {
        const res = await handle(apiRequest("POST", path, cred, {}));
        expect(res.status).toBe(404);
      }

      const openapiRes = await handle(apiRequest("GET", "/openapi.json", cred));
      expect(openapiRes.status).toBe(200);
      expect(openapiRes.headers.get("content-type")).toBe("application/json");
      expect(openapiRes.headers.get(CONTRACT_MAJOR_HEADER)).toBe("1");

      const doc = (await openapiRes.json()) as {
        readonly paths: Record<
          string,
          Record<string, { operationId?: string }>
        >;
      };
      const operationIds = new Set<string>();
      for (const methods of Object.values(doc.paths)) {
        for (const op of Object.values(methods)) {
          if (op.operationId) operationIds.add(op.operationId);
        }
      }
      for (const [path, opId] of droppedRoutes) {
        expect(doc.paths[path]?.post).toBeUndefined();
        expect(operationIds.has(opId)).toBe(false);
      }
    });
  });

  it("enforces http.planning-clock.early-years and http.task-time.calendar-edges over webHandler", async () => {
    await withServerHandler(async ({ handle, cred }) => {
      // Early planning clocks in UTC: 0009 and 0010 return 200 with zero-padded day
      for (const [now, expectedDay] of [
        ["0009-01-01T12:00:00Z", "0009-01-01"],
        ["0010-01-01T12:00:00Z", "0010-01-01"],
      ] as const) {
        const params = new URLSearchParams({ now, time_zone: "UTC" });
        const res = await handle(
          apiRequest(
            "GET",
            `/profiles/work/catalog?${params.toString()}`,
            cred,
          ),
        );
        expect(res.status).toBe(200);
        const body = decodeCatalog(await res.json());
        expect(body.unchanged).toBe(false);
        expect(body.day).toBe(expectedDay);
      }

      // Out-of-range local planning days on Catalog return exact 400 invalid_args
      for (const [now, timeZone] of [
        ["0000-01-01T00:30:00Z", "America/New_York"],
        ["9999-12-31T23:30:00.123456Z", "Pacific/Kiritimati"],
      ] as const) {
        const params = new URLSearchParams({ now, time_zone: timeZone });
        const res = await handle(
          apiRequest(
            "GET",
            `/profiles/work/catalog?${params.toString()}`,
            cred,
          ),
        );
        expect(res.status).toBe(400);
        const err = (await res.json()) as {
          code: string;
          exit_code: number;
          message: string;
        };
        expect(err.code).toBe("invalid_args");
        expect(err.exit_code).toBe(2);
        expect(err.message).toBe(
          "The planning day in this time zone must be between 0000-01-01 and 9999-12-31.",
        );
      }

      // Create the 4 TaskTime edge Tasks and assert exact wire preservation on readback
      const specs = [
        {
          key: "year9",
          title: "Year 9 due",
          due_at: {
            kind: "instant" as const,
            utc: "0009-01-01T12:00:00Z",
            time_zone: "UTC",
          },
        },
        {
          key: "beforeMin",
          title: "Before min due",
          due_at: {
            kind: "instant" as const,
            utc: "0000-01-01T00:00:00Z",
            time_zone: "Etc/GMT+1",
          },
        },
        {
          key: "afterMax",
          title: "After max due",
          due_at: {
            kind: "instant" as const,
            utc: "9999-12-31T23:30:00Z",
            time_zone: "Etc/GMT-1",
          },
        },
        {
          key: "ordinary",
          title: "Ordinary future date",
          due_at: {
            kind: "date" as const,
            date: "2026-06-02",
          },
        },
      ];

      const ids: Record<string, string> = {};
      for (const spec of specs) {
        const createdRes = await handle(
          apiRequest("POST", "/profiles/work/tasks", cred, {
            title: spec.title,
            due_at: spec.due_at,
          }),
        );
        expect(createdRes.status).toBe(200);
        const created = decodeWrite(await createdRes.json());
        ids[spec.key] = created.id;

        const showRes = await handle(
          apiRequest("GET", `/profiles/work/tasks/${created.id}`, cred),
        );
        expect(showRes.status).toBe(200);
        const shown = decodeTask(await showRes.json());
        expect(shown.due_at).toEqual(spec.due_at);
      }

      const overdueIds = async (now: string, timeZone: string) => {
        const params = new URLSearchParams({ now, time_zone: timeZone });
        const res = await handle(
          apiRequest(
            "GET",
            `/profiles/work/views/today?${params.toString()}`,
            cred,
          ),
        );
        expect(res.status).toBe(200);
        const view = decodeView(await res.json());
        expect(view.name).toBe("today");
        expect(view.now).toBe(now);
        const overdue = view.groups.find((g) => g.name === "Overdue");
        return overdue ? overdue.tasks.map((t) => t.id) : [];
      };

      // Fixed 2026-06-01T12:00:00Z in UTC -> Overdue contains before_min and year 9 (count 2)
      const normalOverdue = await overdueIds("2026-06-01T12:00:00Z", "UTC");
      expect(new Set(normalOverdue)).toEqual(
        new Set([ids.beforeMin, ids.year9]),
      );
      expect(normalOverdue).toHaveLength(2);

      // Below representable minimum -> Overdue == []
      const minOverdue = await overdueIds(
        "0000-01-01T00:30:00Z",
        "America/New_York",
      );
      expect(minOverdue).toEqual([]);

      // Above representable maximum -> Overdue contains before_min, year 9, ordinary (excludes after_max)
      const maxOverdue = await overdueIds(
        "9999-12-31T23:30:00.123456Z",
        "Pacific/Kiritimati",
      );
      expect(new Set(maxOverdue)).toEqual(
        new Set([ids.beforeMin, ids.year9, ids.ordinary]),
      );
      expect(maxOverdue).toHaveLength(3);
    });
  });
});
