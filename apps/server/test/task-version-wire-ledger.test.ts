import { createSecretKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { TaskWrite } from "@todo/contract";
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

const decodeWrite = Schema.decodeUnknownSync(TaskWrite);

function assertWireTaskVersion(
  value: unknown,
  expectedId: string,
  expectedVersion: number,
) {
  expect(value).toBeTypeOf("object");
  expect(value).not.toBeNull();
  const record = value as Record<string, unknown>;
  expect(record.id).toBe(expectedId);
  expect(record.version).toBe(expectedVersion);
  expect(Object.hasOwn(record, "entity_version")).toBe(false);
  expect(Object.hasOwn(record, "row_version")).toBe(false);
}

async function withServerHandler(
  run: (ctx: {
    readonly handle: (request: Request) => Promise<Response>;
    readonly cred: string;
  }) => Promise<void>,
) {
  const scratch = createScratchDirectory("m71-wire-tv-");
  try {
    const dbPath = join(scratch.path, "todo.db");
    const passphrase = "ledger-task-version-wire-passphrase";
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
              codec: createCursorCodec(createSecretKey(Buffer.alloc(32, 11))),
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

async function callJson(
  handle: (request: Request) => Promise<Response>,
  method: string,
  path: string,
  cred: string,
  expectedStatus: number,
  payload?: unknown,
) {
  const res = await handle(
    new Request(`http://127.0.0.1:4311${path}`, {
      method,
      headers: {
        host: "127.0.0.1:4311",
        authorization: `Bearer ${cred}`,
        ...(payload === undefined
          ? {}
          : { "content-type": "application/json" }),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    }),
  );
  expect(res.status).toBe(expectedStatus);
  return (await res.json()) as Record<string, unknown>;
}

describe("M7-1 live approved-difference http.task-version.* wire assertions", () => {
  it("exercises all 11 remaining approved-difference wire paths with concurrency version only", async () => {
    await withServerHandler(async ({ handle, cred }) => {
      // 1-2. Setup open blocker (v2) and done task (v2) -> tasks.depend 422 & tasks.batchDepend 200 blockers[]
      const openTask = decodeWrite(
        await callJson(handle, "POST", "/profiles/work/tasks", cred, 200, {
          title: "Open blocker",
        }),
      );
      await callJson(
        handle,
        "PATCH",
        `/profiles/work/tasks/${openTask.id}`,
        cred,
        200,
        { from_version: 1, changes: { title: "Open blocker v2" } },
      );

      const doneTask = decodeWrite(
        await callJson(handle, "POST", "/profiles/work/tasks", cred, 200, {
          title: "Done target",
        }),
      );
      await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${doneTask.id}/transition`,
        cred,
        200,
        { from_version: 1, action: "complete" },
      );

      // (1) tasks.depend 422 details.blockers[]
      const depend422 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${doneTask.id}/dependencies`,
        cred,
        422,
        { blocker_id: openTask.id, from_version: 2 },
      );
      expect(depend422.code).toBe("blocked");
      const dependBlockers = (
        depend422.details as { blockers: readonly unknown[] }
      ).blockers;
      expect(dependBlockers).toHaveLength(1);
      assertWireTaskVersion(dependBlockers[0], openTask.id, 2);

      // (2) tasks.batchDepend 200 results[].error.details.blockers[]
      const batchDepend200 = await callJson(
        handle,
        "POST",
        "/profiles/work/dependencies/batch",
        cred,
        200,
        {
          items: [
            {
              action: "depend",
              dependent_id: doneTask.id,
              blocker_id: openTask.id,
              from_version: 2,
            },
          ],
        },
      );
      const batchResults = batchDepend200.results as readonly {
        readonly error?: {
          readonly code: string;
          readonly details: { readonly blockers: readonly unknown[] };
        };
      }[];
      expect(batchResults[0]?.error?.code).toBe("blocked");
      assertWireTaskVersion(
        batchResults[0]?.error?.details.blockers[0],
        openTask.id,
        2,
      );

      // 3-4. Series setup -> tasks.editSeries 409 /latest & tasks.skipOccurrence 409 /latest
      const recurrence = {
        dtstart: { kind: "date", date: "2026-06-01" },
        rrule: "FREQ=DAILY",
        exdate: [],
      };
      const seriesTask = decodeWrite(
        await callJson(handle, "POST", "/profiles/work/series", cred, 200, {
          task: { title: "Series occurrence" },
          recurrence,
        }),
      );
      await callJson(
        handle,
        "PATCH",
        `/profiles/work/tasks/${seriesTask.id}`,
        cred,
        200,
        { from_version: 1, changes: { title: "Series occurrence v2" } },
      );

      // (3) tasks.editSeries 409 /latest
      const editSeries409 = await callJson(
        handle,
        "PATCH",
        `/profiles/work/tasks/${seriesTask.id}/series`,
        cred,
        409,
        {
          from_version: 1,
          changes: { title: "Series occurrence stale" },
          recurrence,
        },
      );
      assertWireTaskVersion(editSeries409.latest, seriesTask.id, 2);

      // (4) tasks.skipOccurrence 409 /latest
      const skip409 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${seriesTask.id}/skip`,
        cred,
        409,
        { from_version: 1 },
      );
      assertWireTaskVersion(skip409.latest, seriesTask.id, 2);

      // (5) tasks.transition 409 /latest
      const trans409 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${openTask.id}/transition`,
        cred,
        409,
        { from_version: 1, action: "complete" },
      );
      assertWireTaskVersion(trans409.latest, openTask.id, 2);

      // 6-11. Dependency graph pair: blockerA (ext "ext-a") + depB (depends_on blockerA)
      const blockerA = decodeWrite(
        await callJson(handle, "POST", "/profiles/work/tasks", cred, 200, {
          title: "Graph blocker A",
          external_id: "ext-a",
        }),
      );
      await callJson(
        handle,
        "PATCH",
        `/profiles/work/tasks/${blockerA.id}`,
        cred,
        200,
        { from_version: 1, changes: { title: "Graph blocker A v2" } },
      );

      const depB = decodeWrite(
        await callJson(handle, "POST", "/profiles/work/tasks", cred, 200, {
          title: "Graph dependent B",
          external_id: "ext-b",
          depends_on: [blockerA.id],
        }),
      );

      // (6) tasks.transition 422 details.blockers[]
      const transBlock422 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${depB.id}/transition`,
        cred,
        422,
        { from_version: 1, action: "complete" },
      );
      expect(transBlock422.code).toBe("blocked");
      assertWireTaskVersion(
        (transBlock422.details as { blockers: readonly unknown[] }).blockers[0],
        blockerA.id,
        2,
      );

      // Bump depB to v2, then test (7) tasks.undepend 409 /latest
      await callJson(
        handle,
        "PATCH",
        `/profiles/work/tasks/${depB.id}`,
        cred,
        200,
        { from_version: 1, changes: { title: "Graph dependent B v2" } },
      );
      const undepend409 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${depB.id}/dependencies/remove`,
        cred,
        409,
        { blocker_id: blockerA.id, from_version: 1 },
      );
      assertWireTaskVersion(undepend409.latest, depB.id, 2);

      // Complete blockerA (-> v3) and depB (-> v3)
      const completedA = decodeWrite(
        await callJson(
          handle,
          "POST",
          `/profiles/work/tasks/${blockerA.id}/transition`,
          cred,
          200,
          { from_version: 2, action: "complete" },
        ),
      );
      const seqCompleteA = completedA.operation_position?.seq;
      expect(seqCompleteA).toBeTypeOf("number");

      await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${depB.id}/transition`,
        cred,
        200,
        { from_version: 2, action: "complete" },
      );

      // (8) tasks.transition 422 details.done_dependents[] (reopen blockerA while depB is done)
      const transDone422 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${blockerA.id}/transition`,
        cred,
        422,
        { from_version: 3, action: "reopen" },
      );
      expect(transDone422.code).toBe("blocks_done_task");
      assertWireTaskVersion(
        (transDone422.details as { done_dependents: readonly unknown[] })
          .done_dependents[0],
        depB.id,
        3,
      );

      // (9) tasks.importTasks 200 items[].error.details.dependency_error.details.done_dependents[]
      const import200 = await callJson(
        handle,
        "POST",
        "/profiles/work/import",
        cred,
        200,
        {
          items: [
            {
              external_id: "ext-a",
              title: "Graph blocker A v2",
              status: "open",
            },
          ],
        },
      );
      const importItems = import200.items as readonly {
        readonly outcome: string;
        readonly error?: {
          readonly details?: {
            readonly dependency_error?: {
              readonly code: string;
              readonly details: {
                readonly done_dependents: readonly unknown[];
              };
            };
          };
        };
      }[];
      expect(importItems[0]?.outcome).toBe("rejected");
      const depErr = importItems[0]?.error?.details?.dependency_error;
      expect(depErr?.code).toBe("blocks_done_task");
      assertWireTaskVersion(depErr?.details.done_dependents[0], depB.id, 3);

      // (10) tasks.revert 422 details.done_dependents[] (revert completion of blockerA while depB is done)
      const revertDone422 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${blockerA.id}/revert`,
        cred,
        422,
        { from_version: 3, seq: seqCompleteA },
      );
      expect(revertDone422.code).toBe("blocks_done_task");
      assertWireTaskVersion(
        (revertDone422.details as { done_dependents: readonly unknown[] })
          .done_dependents[0],
        depB.id,
        3,
      );

      // Reopen depB (-> v4, capture seqReopenB) and reopen blockerA (-> v4)
      const reopenedB = decodeWrite(
        await callJson(
          handle,
          "POST",
          `/profiles/work/tasks/${depB.id}/transition`,
          cred,
          200,
          { from_version: 3, action: "reopen" },
        ),
      );
      const seqReopenB = reopenedB.operation_position?.seq;
      expect(seqReopenB).toBeTypeOf("number");

      await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${blockerA.id}/transition`,
        cred,
        200,
        { from_version: 3, action: "reopen" },
      );

      // (11) tasks.revert 422 details.blockers[] (revert reopen of depB -> done while blockerA is open at v4)
      const revertBlocked422 = await callJson(
        handle,
        "POST",
        `/profiles/work/tasks/${depB.id}/revert`,
        cred,
        422,
        { from_version: 4, seq: seqReopenB },
      );
      expect(revertBlocked422.code).toBe("blocked");
      assertWireTaskVersion(
        (revertBlocked422.details as { blockers: readonly unknown[] })
          .blockers[0],
        blockerA.id,
        4,
      );
    });
  });
});
