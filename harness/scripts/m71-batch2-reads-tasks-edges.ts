import assert from "node:assert/strict";
import type {
  BatchInvariantCheck,
  BatchSideRun,
  PairStepObservation,
} from "../src/m71-offer8-model.ts";
import { runBatch2CatalogAndHistory } from "./m71-batch2-reads.ts";
import {
  finalizeBatchPair,
  parsePairCliArgs,
  runIsolatedServerSide,
} from "./m71-pair-runtime.ts";
import { purgeTaskCrossSide } from "./m71-purge-helper.ts";

const BATCH_ID = "batch2-reads-and-tasks-edges";
const { args, initialDigests } = parsePairCliArgs(
  "m71-batch2-reads-tasks-edges.ts",
);

async function runBatchSide(
  side: "candidate" | "rewrite",
  binDir: string,
  signal: AbortSignal,
  groups: { pgid: number; remaining: number; unreaped: number }[],
  ports: number[],
): Promise<BatchSideRun> {
  return runIsolatedServerSide(
    side,
    binDir,
    "b2",
    signal,
    groups,
    ports,
    async (ctx) => {
      const steps: PairStepObservation[] = [];
      const invariants: BatchInvariantCheck[] = [];

      await ctx.initProfile("work", true);
      await ctx.initProfile("play", false);
      const owner = await ctx.signIn(ctx.passphrase);

      const tokRwRes = await ctx.request("/auth/tokens", "POST", owner, {
        name: "work-rw",
        profile: "work",
        scope: "read-write",
      });
      assert.equal(tokRwRes.status, 200);
      const workRw = (tokRwRes.body as { credential: string }).credential;

      const tokPlayRes = await ctx.request("/auth/tokens", "POST", owner, {
        name: "play-ro",
        profile: "play",
        scope: "read-only",
      });
      assert.equal(tokPlayRes.status, 200);
      const playRo = (tokPlayRes.body as { credential: string }).credential;

      const rec = async (
        id: string,
        method: string,
        path: string,
        bearer?: string,
        json?: unknown,
        preserveRawTaskVersion = false,
      ) => {
        const res = await ctx.request(path, method, bearer, json);
        steps.push({
          id,
          method,
          path,
          status: res.status,
          body: res.body,
          ...(preserveRawTaskVersion ? { preserveRawTaskVersion: true } : {}),
        });
        return res;
      };

      // --- 1. tasks.create + external_id repeat + invalid input ---
      const aRes = await rec(
        "create-task-a",
        "POST",
        "/profiles/work/tasks",
        workRw,
        {
          title: "Alpha blocker rent",
          description: "Base blocker task",
          priority: "P1",
          tag_names: ["core"],
          external_id: "ext-alpha",
          attachments: [{ kind: "link", url: "https://example.invalid/doc" }],
        },
      );
      assert.equal(aRes.status, 200);
      const taskAId = (aRes.body as { id: string }).id;

      await rec(
        "create-repeat-ext-refusal",
        "POST",
        "/profiles/work/tasks",
        workRw,
        {
          title: "Duplicate ext",
          external_id: "ext-alpha",
        },
      );
      await rec(
        "create-invalid-blank-title",
        "POST",
        "/profiles/work/tasks",
        workRw,
        {
          title: "   ",
        },
      );

      const bRes = await rec(
        "create-task-b-dep",
        "POST",
        "/profiles/work/tasks",
        workRw,
        {
          title: "Beta dependent",
          external_id: "ext-beta",
          depends_on: [taskAId],
        },
      );
      assert.equal(bRes.status, 200);
      const taskBId = (bRes.body as { id: string }).id;

      // Two edits on A to produce historical before/after snapshots (v1 -> v2 -> v3 -> then v2 base for noop)
      await rec(
        "edit-a-v2",
        "PATCH",
        `/profiles/work/tasks/${taskAId}`,
        workRw,
        {
          from_version: 1,
          changes: { title: "Alpha blocker rent v2" },
        },
      );

      // Edit B once to v2 so B has Version 2 while holding edge B -> A
      await rec(
        "edit-b-v2",
        "PATCH",
        `/profiles/work/tasks/${taskBId}`,
        workRw,
        {
          from_version: 1,
          changes: { title: "Beta dependent v2" },
        },
      );

      // --- 2. http.dependency.no-op-version (stale Version 1 depend/undepend while B is Version 2) ---
      const noopDep = await rec(
        "dep-noop-already-present",
        "POST",
        `/profiles/work/tasks/${taskBId}/dependencies`,
        workRw,
        { blocker_id: taskAId, from_version: 1 },
      );
      const noopUndep = await rec(
        "dep-noop-already-absent",
        "POST",
        `/profiles/work/tasks/${taskAId}/dependencies/remove`,
        workRw,
        { blocker_id: taskBId, from_version: 1 },
      );
      const nd = noopDep.body as {
        outcome?: string;
        seq?: unknown;
        from_version?: number;
        to_version?: number;
        warnings?: unknown[];
      };
      const nu = noopUndep.body as {
        outcome?: string;
        seq?: unknown;
        from_version?: number;
        to_version?: number;
        warnings?: unknown[];
      };
      invariants.push({
        id: "dependency-noop-unchanged-versions",
        passed:
          noopDep.status === 200 &&
          nd.outcome === "unchanged" &&
          nd.seq === null &&
          nd.from_version === 2 &&
          nd.to_version === 2 &&
          Array.isArray(nd.warnings) &&
          nd.warnings.length === 0 &&
          noopUndep.status === 200 &&
          nu.outcome === "unchanged" &&
          nu.seq === null &&
          nu.from_version === 2 &&
          nu.to_version === 2,
        detail: `dep=${JSON.stringify(nd)} undep=${JSON.stringify(nu)}`,
      });

      // --- 3. Blocked & blocks_done_task witnesses + Revert (populates History witness + replay paths) ---
      await rec(
        "transition-b-blocked",
        "POST",
        `/profiles/work/tasks/${taskBId}/transition`,
        workRw,
        { from_version: 2, action: "complete" },
      );
      await rec(
        "transition-a-complete",
        "POST",
        `/profiles/work/tasks/${taskAId}/transition`,
        workRw,
        { from_version: 2, action: "complete" },
      );
      await rec(
        "transition-b-complete",
        "POST",
        `/profiles/work/tasks/${taskBId}/transition`,
        workRw,
        { from_version: 2, action: "complete" },
      );
      await rec(
        "transition-a-blocks-done",
        "POST",
        `/profiles/work/tasks/${taskAId}/transition`,
        workRw,
        { from_version: 3, action: "reopen" },
      );
      await rec(
        "transition-b-reopen",
        "POST",
        `/profiles/work/tasks/${taskBId}/transition`,
        workRw,
        { from_version: 3, action: "reopen" },
      );
      await rec(
        "transition-a-reopen",
        "POST",
        `/profiles/work/tasks/${taskAId}/transition`,
        workRw,
        { from_version: 3, action: "reopen" },
      );

      // Revert latest committed event (TaskReopened) -> 200 OK TaskReverted (event.tasks.item.{before,after})
      const histForRevert = await ctx.request(
        `/profiles/work/tasks/${taskAId}/history`,
        "GET",
        workRw,
      );
      const reopenEntry = Array.isArray(histForRevert.body)
        ? (
            histForRevert.body as { seq?: number; event?: { kind?: string } }[]
          ).find((e) => e.event?.kind === "TaskReopened")
        : undefined;
      assert.ok(reopenEntry?.seq !== undefined, "Expected TaskReopened seq");
      await rec(
        "revert-a-reopen",
        "POST",
        `/profiles/work/tasks/${taskAId}/revert`,
        workRw,
        { from_version: 4, seq: reopenEntry.seq },
      );

      // Recurring series transition -> next_occurrences[], then purge occ2 to populate replay.tasks.item.{before,after}
      const seriesRes = await rec(
        "create-series-task",
        "POST",
        "/profiles/work/series",
        workRw,
        {
          task: { title: "Recurring rent check" },
          recurrence: {
            dtstart: { kind: "date", date: "2026-06-01" },
            rrule: "FREQ=DAILY",
            exdate: [],
          },
        },
      );
      const seriesTaskId = (seriesRes.body as { id: string }).id;
      await rec(
        "transition-series-complete",
        "POST",
        `/profiles/work/tasks/${seriesTaskId}/transition`,
        workRw,
        { from_version: 1, action: "complete" },
      );
      const histSeriesBeforePurge = await ctx.request(
        `/profiles/work/tasks/${seriesTaskId}/history`,
        "GET",
        workRw,
      );
      const seriesCompEntry = Array.isArray(histSeriesBeforePurge.body)
        ? (
            histSeriesBeforePurge.body as {
              event?: { kind?: string; next_occurrences?: { id: string }[] };
            }[]
          ).find((e) => e.event?.kind === "TaskCompleted")
        : undefined;
      const occ2Id = seriesCompEntry?.event?.next_occurrences?.[0]?.id ?? "";
      assert.ok(occ2Id.length > 0, "Expected spawned occurrence occ2");
      await rec(
        "delete-series-occ2",
        "DELETE",
        `/profiles/work/tasks/${occ2Id}?from_version=1`,
        workRw,
      );
      const purgeOcc2 = await purgeTaskCrossSide(ctx, owner, "work", occ2Id, 2);

      // Move / Purge on a throwaway task + History redaction check
      const purgeTarget = await rec(
        "create-purge-target",
        "POST",
        "/profiles/work/tasks",
        workRw,
        { title: "Sensitive secret title" },
      );
      const purgeId = (purgeTarget.body as { id: string }).id;
      await rec(
        "delete-purge-target",
        "DELETE",
        `/profiles/work/tasks/${purgeId}?from_version=1`,
        workRw,
      );
      const purgeMain = await purgeTaskCrossSide(
        ctx,
        owner,
        "work",
        purgeId,
        2,
      );
      invariants.push({
        id: "purge-targets-applied",
        passed: purgeOcc2.status === 200 && purgeMain.status === 200,
        detail: `occ2=${purgeOcc2.status} main=${purgeMain.status}`,
      });

      // Delete B (depends on A) -> 422 has_dependencies, dry_run preview, confirmed delete, overlong 404
      await rec(
        "delete-b-refused-deps",
        "DELETE",
        `/profiles/work/tasks/${taskBId}?from_version=4`,
        workRw,
      );
      const delPreview = await rec(
        "delete-b-preview",
        "DELETE",
        `/profiles/work/tasks/${taskBId}?from_version=4&with_dependencies=true&dry_run=true`,
        workRw,
      );
      const fp =
        (delPreview.body as { dependency_fingerprint?: string })
          .dependency_fingerprint ?? "";
      await rec(
        "delete-b-confirmed",
        "DELETE",
        `/profiles/work/tasks/${taskBId}?from_version=4&with_dependencies=true&dependency_fingerprint=${encodeURIComponent(fp)}`,
        workRw,
      );
      await rec(
        "delete-overlong-404",
        "DELETE",
        `/profiles/work/tasks/${"x".repeat(250)}?from_version=1`,
        workRw,
      );

      // --- 4. reads.show + reads.list + search spans + work-budget 422 ---
      await rec(
        "show-task-a",
        "GET",
        `/profiles/work/tasks/${taskAId}`,
        workRw,
      );
      await rec(
        "show-deleted-b-404",
        "GET",
        `/profiles/work/tasks/${taskBId}`,
        workRw,
      );
      await rec(
        "list-tasks-planning",
        "GET",
        "/profiles/work/tasks?order=planning",
        workRw,
      );
      const listPlain = await ctx.request(
        "/profiles/work/tasks",
        "GET",
        workRw,
      );
      const sortedPlain = Array.isArray(listPlain.body)
        ? [...listPlain.body].sort((x, y) =>
            String((x as { title?: string }).title ?? "").localeCompare(
              String((y as { title?: string }).title ?? ""),
            ),
          )
        : listPlain.body;
      steps.push({
        id: "list-tasks-ordinary",
        method: "GET",
        path: "/profiles/work/tasks",
        status: listPlain.status,
        body: sortedPlain,
      });
      await rec(
        "list-tasks-empty",
        "GET",
        "/profiles/work/tasks?text=nomatchtoken",
        workRw,
      );
      await rec(
        "list-tasks-match-spans",
        "GET",
        "/profiles/work/tasks?text=Alpha",
        workRw,
      );

      // Work-budget 422 trigger (3 x \uFDFA x 100,000 exceeds 5,000,000 budget on ?text=rent)
      for (let i = 1; i <= 3; i++) {
        await rec(
          `create-heavy-search-task-${i}`,
          "POST",
          "/profiles/work/tasks",
          workRw,
          {
            title: `Rent heavy ${i}`,
            description: "\uFDFA".repeat(100_000),
          },
        );
      }
      await rec(
        "list-tasks-budget-422",
        "GET",
        "/profiles/work/tasks?text=rent",
        workRw,
      );

      // Sections 5–6 (catalog, views, history, and 10/10 raw version snapshots)
      await runBatch2CatalogAndHistory({
        rec,
        invariants,
        owner,
        workRw,
        playRo,
        taskAId,
        taskBId,
        seriesTaskId,
        purgeId,
        histSeriesBeforePurge: histSeriesBeforePurge.body,
      });

      return {
        batchId: BATCH_ID,
        side,
        steps,
        sse: [],
        cli: [],
        invariants,
      };
    },
  );
}

const signal = AbortSignal.timeout(120_000);
const groups: { pgid: number; remaining: number; unreaped: number }[] = [];
const ports: number[] = [];

const candidate = await runBatchSide(
  "candidate",
  args.candidateDir,
  signal,
  groups,
  ports,
);
const rewrite = await runBatchSide(
  "rewrite",
  args.rewriteDir,
  signal,
  groups,
  ports,
);

finalizeBatchPair(args, initialDigests, candidate, rewrite, groups, ports);
