import assert from "node:assert/strict";
import {
  type BatchInvariantCheck,
  type BatchSideRun,
  isRecord,
  type PairStepObservation,
  type SseStreamObservation,
} from "../src/m71-offer8-model.ts";
import {
  buildSseObs,
  finalizeBatchPair,
  parsePairCliArgs,
  runIsolatedServerSide,
} from "./m71-pair-runtime.ts";

const BATCH_ID = "batch4-snapshots-and-reload";
const { args, initialDigests } = parsePairCliArgs(
  "m71-batch4-snapshots-reload.ts",
);

function isValidSnapshotMeta(
  side: "candidate" | "rewrite",
  snap: unknown,
): boolean {
  if (!isRecord(snap)) return false;
  const expectedSchema = side === "candidate" ? 7 : 10;
  return (
    snap.schema_version === expectedSchema &&
    typeof snap.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(snap.sha256) &&
    typeof snap.size === "number" &&
    snap.size > 0
  );
}

function projectSnapshotMeta(snap: unknown): unknown {
  if (!isRecord(snap)) return snap;
  const { schema_version: _sv, sha256: _sha, size: _sz, ...rest } = snap;
  return rest;
}

function projectSnapshotList(items: unknown): unknown {
  if (!Array.isArray(items)) return items;
  return items
    .filter((s) => !(isRecord(s) && s.reason === "daily"))
    .map(projectSnapshotMeta);
}

function projectRestoreBody(body: unknown): unknown {
  if (!isRecord(body)) return body;
  return {
    ...body,
    ...(body.safety_snapshot !== undefined
      ? { safety_snapshot: projectSnapshotMeta(body.safety_snapshot) }
      : {}),
  };
}

function projectPruneBody(body: unknown): unknown {
  if (!isRecord(body)) return body;
  return {
    ...body,
    removed: projectSnapshotList(body.removed),
  };
}

async function runSide(
  side: "candidate" | "rewrite",
  binDir: string,
  signal: AbortSignal,
  groups: { pgid: number; remaining: number; unreaped: number }[],
  ports: number[],
): Promise<BatchSideRun> {
  return runIsolatedServerSide(
    side,
    binDir,
    "b4",
    signal,
    groups,
    ports,
    async (ctx) => {
      const steps: PairStepObservation[] = [];
      const sse: SseStreamObservation[] = [];
      const invariants: BatchInvariantCheck[] = [];

      await ctx.initProfile("work", true);
      const owner = await ctx.signIn(ctx.passphrase);
      const nonOwnerRes = await ctx.request("/auth/tokens", "POST", owner, {
        name: "work-writer",
        profile: "work",
        scope: "read-write",
      });
      assert.equal(nonOwnerRes.status, 200);
      const workWriter = (nonOwnerRes.body as { credential: string })
        .credential;

      const rec = async (
        id: string,
        method: string,
        path: string,
        bearer?: string,
        json?: unknown,
        projectBody?: (body: unknown) => unknown,
      ) => {
        const res = await ctx.request(path, method, bearer, json);
        steps.push({
          id,
          method,
          path,
          status: res.status,
          body: projectBody ? projectBody(res.body) : res.body,
        });
        return res;
      };

      // Seed active task + deleted task before Snapshot
      const keepRes = await rec(
        "seed-keep",
        "POST",
        "/profiles/work/tasks",
        workWriter,
        {
          title: "Keep in snapshot",
        },
      );
      const keepId = (keepRes.body as { id: string }).id;

      const delRes = await rec(
        "seed-deleted",
        "POST",
        "/profiles/work/tasks",
        workWriter,
        {
          title: "Deleted before snapshot",
        },
      );
      const delId = (delRes.body as { id: string }).id;
      await rec(
        "seed-delete-apply",
        "DELETE",
        `/profiles/work/tasks/${delId}?from_version=1`,
        workWriter,
      );

      // 1. Create, List (incl. non-owner 403), Show (valid + 404 + invalid 400)
      const snapCreate = await rec(
        "snapshot-create",
        "POST",
        "/snapshots",
        owner,
        { reason: "m71-batch4-checkpoint" },
        projectSnapshotMeta,
      );
      assert.equal(snapCreate.status, 200);
      const snapId = (snapCreate.body as { id: string }).id;

      const snapList = await rec(
        "snapshot-list-owner",
        "GET",
        "/snapshots",
        owner,
        undefined,
        (b) =>
          isRecord(b)
            ? { ...b, snapshots: projectSnapshotList(b.snapshots) }
            : b,
      );
      const listedSnaps =
        isRecord(snapList.body) && Array.isArray(snapList.body.snapshots)
          ? snapList.body.snapshots
          : [];
      invariants.push({
        id: "snapshot-metadata-and-daily-valid",
        passed:
          isValidSnapshotMeta(side, snapCreate.body) &&
          listedSnaps.some((s) => isRecord(s) && s.reason === "daily") &&
          listedSnaps.every((s) => isValidSnapshotMeta(side, s)),
        detail: `listed=${listedSnaps.length}`,
      });
      await rec("snapshot-list-nonowner-403", "GET", "/snapshots", workWriter);
      await rec(
        "snapshot-show-ok",
        "GET",
        `/snapshots/${snapId}`,
        owner,
        undefined,
        projectSnapshotMeta,
      );
      await rec(
        "snapshot-show-missing-404",
        "GET",
        "/snapshots/missing-snap-id",
        owner,
      );
      await rec("snapshot-show-bad-400", "GET", "/snapshots/bad%20id", owner);

      // Post-snapshot mutation
      const laterRes = await rec(
        "create-after-snapshot",
        "POST",
        "/profiles/work/tasks",
        workWriter,
        {
          title: "Only exists after snapshot",
        },
      );
      const laterId = (laterRes.body as { id: string }).id;

      // 2. Open live SSE stream, restore dry_run then restore apply -> reload precedes post-restore op & no unscoped ops
      const liveOpen = await ctx.openSse("/profiles/work/events", owner);
      assert.equal(liveOpen.kind, "stream");
      const liveStream = liveOpen.stream;
      const readyFrame = await liveStream.readNext();
      assert.ok(readyFrame !== null);
      assert.equal(readyFrame.event, "ready");
      await liveStream.readUntil(
        (f) =>
          f.event === "operation" &&
          JSON.stringify(f.data).includes("Only exists after snapshot"),
        16,
      );

      await rec(
        "snapshot-restore-dry",
        "POST",
        `/snapshots/${snapId}/restore`,
        owner,
        {
          dry_run: true,
        },
      );

      const restoreApply = await rec(
        "snapshot-restore-apply",
        "POST",
        `/snapshots/${snapId}/restore`,
        owner,
        { dry_run: false },
        projectRestoreBody,
      );
      invariants.push({
        id: "snapshot-restore-safety-meta-valid",
        passed:
          isRecord(restoreApply.body) &&
          isValidSnapshotMeta(side, restoreApply.body.safety_snapshot),
        detail: `status=${restoreApply.status}`,
      });
      assert.equal(restoreApply.status, 200);
      const restoreGen =
        (restoreApply.body as { generation?: string; seq_after?: number })
          .generation ?? "";
      const restoreSeq =
        (restoreApply.body as { seq_after?: number }).seq_after ?? 0;

      // Create post-restore task so reload order vs subsequent op is directly observed
      await rec(
        "create-post-restore",
        "POST",
        "/profiles/work/tasks",
        workWriter,
        {
          title: "After restore task",
        },
      );

      const reloadAndPost = await liveStream.readUntil(
        (f) =>
          f.event === "operation" &&
          JSON.stringify(f.data).includes("After restore task"),
        16,
      );
      await liveStream.close();

      const liveFrames = [readyFrame, ...reloadAndPost.frames];
      const reloadIdx = liveFrames.findIndex((f) => f.event === "reload");
      const postOpIdx = liveFrames.findIndex(
        (f) =>
          f.event === "operation" &&
          JSON.stringify(f.data).includes("After restore task"),
      );
      const leakedNullProfileOp = liveFrames.some((f) => {
        const s = JSON.stringify(f.data);
        return (
          f.event === "operation" &&
          (s.includes("DatabaseRestored") || s.includes("AuthChanged"))
        );
      });
      invariants.push({
        id: "sse-reload-before-post-restore-op-and-null-scope",
        passed: reloadIdx >= 1 && postOpIdx > reloadIdx && !leakedNullProfileOp,
        detail: `reloadIdx=${reloadIdx} postOpIdx=${postOpIdx} leaked=${String(leakedNullProfileOp)}`,
      });
      sse.push(
        buildSseObs(
          "live-restore-stream",
          liveStream.status,
          liveStream.headers,
          liveFrames,
          reloadAndPost.ended,
        ),
      );

      // 3. Reconnect SSE with stale generation / ahead cursor -> ready then reload
      for (const [label, path, hdrs] of [
        [
          "sse-reconnect-stale-gen",
          "/profiles/work/events",
          { "X-Todo-Generation": "initial", "Last-Event-ID": "1" },
        ],
        [
          "sse-reconnect-ahead-cursor",
          "/profiles/work/events",
          { "X-Todo-Generation": restoreGen, "Last-Event-ID": "999999" },
        ],
      ] as const) {
        const conn = await ctx.openSse(path, owner, hdrs, 10_000);
        assert.equal(conn.kind, "stream");
        const f1 = await conn.stream.readNext();
        const f2 = await conn.stream.readNext();
        await conn.stream.close();
        invariants.push({
          id: label,
          passed:
            f1?.event === "ready" &&
            f2?.event === "reload" &&
            (f2.data as { generation?: string }).generation === restoreGen &&
            typeof (f2.data as { seq?: number }).seq === "number" &&
            ((f2.data as { seq?: number }).seq ?? 0) >= restoreSeq,
          detail: `f1=${f1?.event} f2=${f2?.event} gen=${String((f2?.data as { generation?: string } | undefined)?.generation)}`,
        });
        sse.push(
          buildSseObs(
            label,
            conn.stream.status,
            conn.stream.headers,
            [...(f1 ? [f1] : []), ...(f2 ? [f2] : [])],
            false,
          ),
        );
      }

      // 4. Verify restored active Task present, post-snapshot Task gone, deleted Task History readable
      await rec(
        "read-restored-keep",
        "GET",
        `/profiles/work/tasks/${keepId}`,
        workWriter,
      );
      await rec(
        "read-reverted-later-404",
        "GET",
        `/profiles/work/tasks/${laterId}`,
        workWriter,
      );
      await rec(
        "read-restored-deleted-history",
        "GET",
        `/profiles/work/tasks/${delId}/history`,
        workWriter,
        undefined,
      );

      // 5. Prune preview + apply
      await rec(
        "snapshot-prune-dry",
        "POST",
        "/snapshots/prune",
        owner,
        { dry_run: true },
        projectPruneBody,
      );
      await rec(
        "snapshot-prune-apply",
        "POST",
        "/snapshots/prune",
        owner,
        { dry_run: false },
        projectPruneBody,
      );

      return {
        batchId: BATCH_ID,
        side,
        steps,
        sse,
        cli: [],
        invariants,
      };
    },
  );
}

const signal = AbortSignal.timeout(120_000);
const groups: { pgid: number; remaining: number; unreaped: number }[] = [];
const ports: number[] = [];

const candidate = await runSide(
  "candidate",
  args.candidateDir,
  signal,
  groups,
  ports,
);
const rewrite = await runSide(
  "rewrite",
  args.rewriteDir,
  signal,
  groups,
  ports,
);

finalizeBatchPair(args, initialDigests, candidate, rewrite, groups, ports);
