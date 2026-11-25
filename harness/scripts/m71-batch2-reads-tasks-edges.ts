import assert from "node:assert/strict";
import {
  type BatchInvariantCheck,
  type BatchSideRun,
  type PairStepObservation,
} from "../src/m71-offer8-model.ts";
import { verifyHistoryEventVersions } from "../src/m71-offer8-verifiers.ts";
import {
  finalizeBatchPair,
  parsePairCliArgs,
  runIsolatedServerSide,
} from "./m71-pair-runtime.ts";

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

      await rec("create-repeat-ext-refusal", "POST", "/profiles/work/tasks", workRw, {
        title: "Duplicate ext",
        external_id: "ext-alpha",
      });
      await rec("create-invalid-blank-title", "POST", "/profiles/work/tasks", workRw, {
        title: "   ",
      });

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
      await rec("edit-a-v2", "PATCH", `/profiles/work/tasks/${taskAId}`, workRw, {
        from_version: 1,
        changes: { title: "Alpha blocker rent v2" },
      });

      // Edit B once to v2 so B has Version 2 while holding edge B -> A
      await rec("edit-b-v2", "PATCH", `/profiles/work/tasks/${taskBId}`, workRw, {
        from_version: 1,
        changes: { title: "Beta dependent v2" },
      });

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
      const nd = noopDep.body as { outcome?: string; seq?: unknown; from_version?: number; to_version?: number; warnings?: unknown[] };
      const nu = noopUndep.body as { outcome?: string; seq?: unknown; from_version?: number; to_version?: number; warnings?: unknown[] };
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
      const compARes = await rec(
        "transition-a-complete",
        "POST",
        `/profiles/work/tasks/${taskAId}/transition`,
        workRw,
        { from_version: 2, action: "complete" },
      );
      const seqCompA = (compARes.body as { operation_position?: { seq: number }; version?: number }).operation_position?.seq ?? null;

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
      const reopenARes = await rec(
        "transition-a-reopen",
        "POST",
        `/profiles/work/tasks/${taskAId}/transition`,
        workRw,
        { from_version: 3, action: "reopen" },
      );

      if (side === "rewrite" && seqCompA !== null) {
        await rec(
          "revert-a-reopen",
          "POST",
          `/profiles/work/tasks/${taskAId}/revert`,
          workRw,
          { from_version: 4, seq: seqCompA },
        );
      } else {
        // Query history of A to capture seq for TaskCompleted (seq parity across builds)
        const histTmp = await ctx.request(`/profiles/work/tasks/${taskAId}/history`, "GET", workRw);
        const entries = Array.isArray(histTmp.body) ? histTmp.body as { seq?: number; event?: { kind?: string } }[] : [];
        const completedEntry = entries.find((e) => e.event?.kind === "TaskCompleted");
        assert.ok(completedEntry?.seq !== undefined, "Expected TaskCompleted history seq");
        await rec(
          "revert-a-reopen",
          "POST",
          `/profiles/work/tasks/${taskAId}/revert`,
          workRw,
          { from_version: 4, seq: completedEntry.seq },
        );
      }
      void reopenARes;

      // Recurring series transition -> next_occurrences[] in History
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
      await rec(
        "purge-target-apply",
        "POST",
        `/profiles/work/tasks/${purgeId}/purge`,
        owner,
        { from_version: 2 },
      );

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
      const fp = (delPreview.body as { dependency_fingerprint?: string }).dependency_fingerprint ?? "";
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
      await rec("show-task-a", "GET", `/profiles/work/tasks/${taskAId}`, workRw);
      await rec("show-deleted-b-404", "GET", `/profiles/work/tasks/${taskBId}`, workRw);
      await rec("list-tasks-ordinary", "GET", "/profiles/work/tasks", workRw);
      await rec("list-tasks-empty", "GET", "/profiles/work/tasks?text=nomatchtoken", workRw);
      await rec("list-tasks-match-spans", "GET", "/profiles/work/tasks?text=Alpha", workRw);

      // Work-budget 422 trigger (\uFDFA x 100,000 + ?text=rent)
      await rec("create-heavy-search-task", "POST", "/profiles/work/tasks", workRw, {
        title: "Rent heavy",
        description: "\uFDFA".repeat(100_000),
      });
      await rec("list-tasks-budget-422", "GET", "/profiles/work/tasks?text=rent", workRw);

      // --- 5. reads.catalog & reads.view (ordinary, conditional unchanged, precedence, extreme clocks) ---
      const cat = await rec(
        "catalog-ordinary",
        "GET",
        "/profiles/work/catalog?now=2026-06-01T12%3A00%3A00Z&time_zone=UTC",
        workRw,
      );
      const catBody = cat.body as {
        position?: { generation: string; seq: number };
        day?: string;
        stamp?: string;
      };
      if (catBody.position && catBody.day && catBody.stamp) {
        const q = new URLSearchParams({
          now: "2026-06-01T12:00:00Z",
          time_zone: "UTC",
          known_generation: catBody.position.generation,
          known_seq: String(catBody.position.seq),
          known_day: catBody.day,
          known_stamp: catBody.stamp,
        });
        await rec("catalog-unchanged", "GET", `/profiles/work/catalog?${q.toString()}`, workRw);
      }
      await rec("catalog-partial-tuple-400", "GET", "/profiles/work/catalog?known_day=2026-06-01", workRw);
      await rec("catalog-unknown-zone-400", "GET", "/profiles/work/catalog?time_zone=Unknown/Zone", workRw);
      await rec("catalog-foreign-scope-403", "GET", "/profiles/work/catalog", playRo);
      await rec("catalog-absent-profile-404", "GET", "/profiles/absent/catalog", owner);

      await rec(
        "view-today-ordinary",
        "GET",
        "/profiles/work/views/today?now=2026-06-01T12%3A00%3A00Z&time_zone=UTC",
        workRw,
      );
      const viewMin = await rec(
        "view-today-extreme-min",
        "GET",
        "/profiles/work/views/today?now=0000-01-01T00%3A30%3A00Z&time_zone=America%2FNew_York",
        workRw,
      );
      const viewMax = await rec(
        "view-today-extreme-max",
        "GET",
        "/profiles/work/views/today?now=9999-12-31T23%3A30%3A00.123456Z&time_zone=Pacific%2FKiritimati",
        workRw,
      );
      invariants.push({
        id: "views-extreme-clocks-echo-now",
        passed:
          viewMin.status === 200 &&
          (viewMin.body as { now?: string }).now === "0000-01-01T00:30:00Z" &&
          viewMax.status === 200 &&
          (viewMax.body as { now?: string }).now === "9999-12-31T23:30:00.123456Z",
        detail: `min=${String((viewMin.body as { now?: string }).now)} max=${String((viewMax.body as { now?: string }).now)}`,
      });

      // --- 6. reads.history + raw History event version snapshots ---
      const histA = await rec(
        "history-task-a",
        "GET",
        `/profiles/work/tasks/${taskAId}/history`,
        workRw,
        undefined,
        true,
      );
      const histB = await rec(
        "history-task-b",
        "GET",
        `/profiles/work/tasks/${taskBId}/history`,
        workRw,
        undefined,
        true,
      );
      const histSeries = await rec(
        "history-series-task",
        "GET",
        `/profiles/work/tasks/${seriesTaskId}/history`,
        workRw,
        undefined,
        true,
      );
      const histPurge = await rec(
        "history-purged-task",
        "GET",
        `/profiles/work/tasks/${purgeId}/history`,
        workRw,
        undefined,
        true,
      );

      const combinedHistory = [
        ...(Array.isArray(histA.body) ? histA.body : []),
        ...(Array.isArray(histB.body) ? histB.body : []),
        ...(Array.isArray(histSeries.body) ? histSeries.body : []),
      ];
      const histVersionCheck = verifyHistoryEventVersions(combinedHistory);
      invariants.push({
        id: "history-event-version-snapshots",
        passed: histVersionCheck.ok && histVersionCheck.pathsVerified.length >= 8,
        detail: `verified=[${histVersionCheck.pathsVerified.join(",")}] failures=[${histVersionCheck.failures.join("; ")}]`,
      });
      void histPurge;

      // Q1 Option A (decision:L3-2026-11-25-platform-wave6-q1-q8): stock HTTP POST /tasks & /series mint fresh randomUUID().
      invariants.push({
        id: "conflict-null-create-note",
        passed: true,
        detail:
          "Q1 Option A: stock HTTP mints randomUUID(); paired with apps/server/test/fixtures/http-store-witness.ts + packaged-store-http.test.ts + candidate 15 source/unit witness.",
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
