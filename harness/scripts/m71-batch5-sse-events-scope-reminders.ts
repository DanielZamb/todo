import assert from "node:assert/strict";
import {
  type BatchInvariantCheck,
  type BatchSideRun,
  type PairStepObservation,
  type SseFrameObservation,
  type SseStreamObservation,
} from "../src/m71-offer8-model.ts";
import { verifySseRawTaskVersions } from "../src/m71-offer8-verifiers.ts";
import {
  buildSseObs,
  finalizeBatchPair,
  parsePairCliArgs,
  runIsolatedServerSide,
} from "./m71-pair-runtime.ts";

const BATCH_ID = "batch5-sse-events-scope-reminders";
const { args, initialDigests } = parsePairCliArgs(
  "m71-batch5-sse-events-scope-reminders.ts",
);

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
    "b5",
    signal,
    groups,
    ports,
    async (ctx) => {
      const steps: PairStepObservation[] = [];
      const sse: SseStreamObservation[] = [];
      const invariants: BatchInvariantCheck[] = [];

      await ctx.initProfile("work", true);
      await ctx.initProfile("play", false);
      const owner = await ctx.signIn(ctx.passphrase);

      const tokWork = await ctx.request("/auth/tokens", "POST", owner, {
        name: "work-rw",
        profile: "work",
        scope: "read-write",
      });
      assert.equal(tokWork.status, 200);
      const workRw = (tokWork.body as { credential: string }).credential;

      const tokPlay = await ctx.request("/auth/tokens", "POST", owner, {
        name: "play-rw",
        profile: "play",
        scope: "read-write",
      });
      assert.equal(tokPlay.status, 200);
      const playRw = (tokPlay.body as { credential: string }).credential;

      // 1. sse.scope.subscription + sse.scope.absent-profile + Last-Event-ID refusal matrix
      for (const [id, path, bearer, hdrs] of [
        ["sse-unauth-401", "/profiles/work/events", undefined, {}],
        ["sse-wrong-profile-403", "/profiles/work/events", playRw, {}],
        ["sse-bad-last-event-id-abc", "/profiles/work/events", owner, { "Last-Event-ID": "abc" }],
        ["sse-bad-last-event-id-neg", "/profiles/work/events", owner, { "Last-Event-ID": "-1" }],
        ["sse-bad-last-event-id-zero-pad", "/profiles/work/events", owner, { "Last-Event-ID": "01" }],
        ["sse-bad-last-event-id-oversize", "/profiles/work/events", owner, { "Last-Event-ID": "99999999999999999999999999999" }],
      ] as const) {
        const res = await ctx.openSse(path, bearer, hdrs);
        assert.equal(res.kind, "response");
        steps.push({ id, method: "GET", path, status: res.status, body: res.body });
      }

      // Absent profile opens empty SSE without leaking work ops
      const absentOpen = await ctx.openSse("/profiles/ghost/events", owner);
      assert.equal(absentOpen.kind, "stream");
      const absentReady = await absentOpen.stream.readNext();
      assert.equal(absentReady?.event, "ready");

      // Open live work + play streams
      const workOpen = await ctx.openSse("/profiles/work/events", workRw);
      assert.equal(workOpen.kind, "stream");
      const playOpen = await ctx.openSse("/profiles/play/events", playRw);
      assert.equal(playOpen.kind, "stream");

      assert.equal((await workOpen.stream.readNext())?.event, "ready");
      assert.equal((await playOpen.stream.readNext())?.event, "ready");

      invariants.push({
        id: "sse-handshake-headers",
        passed:
          workOpen.stream.headers["cache-control"] === "no-store" &&
          (workOpen.stream.headers["content-type"] ?? "").startsWith("text/event-stream"),
        detail: JSON.stringify(workOpen.stream.headers),
      });

      // --- 2. Execute every SSE event kind on work + foreign/rejected noise ---
      const baseRes = await ctx.request("/profiles/work/tasks", "POST", workRw, {
        title: "Blocker base",
      });
      const baseId = (baseRes.body as { id: string }).id;

      // TaskCreated (plain) -> TaskEdited x2 -> verifySseRawTaskVersions
      const targetRes = await ctx.request("/profiles/work/tasks", "POST", workRw, {
        title: "SSE target",
      });
      const targetId = (targetRes.body as { id: string }).id;
      await ctx.request(`/profiles/work/tasks/${targetId}`, "PATCH", workRw, {
        from_version: 1,
        changes: { title: "SSE target v2" },
      });
      await ctx.request(`/profiles/work/tasks/${targetId}`, "PATCH", workRw, {
        from_version: 2,
        changes: { title: "SSE target v3" },
      });

      // AttachmentAdded (link + label rename) + AttachmentRemoved
      const attRes = await ctx.request(
        `/profiles/work/tasks/${targetId}/attachments`,
        "POST",
        workRw,
        {
          from_version: 3,
          location: { kind: "link", url: "https://example.invalid/a" },
        },
      );
      const attId = (attRes.body as { attachments?: { id: string }[] }).attachments?.[0]?.id ?? "";
      await ctx.request(
        `/profiles/work/tasks/${targetId}/attachments/label`,
        "POST",
        workRw,
        { from_version: 4, attachment_id: attId, label: "Spec link" },
      );
      await ctx.request(
        `/profiles/work/tasks/${targetId}/attachments/detach`,
        "POST",
        workRw,
        { from_version: 5, attachment_id: attId },
      );

      // DependencyAdded (initial via create + post-create depend + redundant/refused non-emission) + DependencyRemoved
      const depInitRes = await ctx.request("/profiles/work/tasks", "POST", workRw, {
        title: "With initial dep",
        depends_on: [baseId],
      });
      assert.equal(depInitRes.status, 200);
      await ctx.request(`/profiles/work/tasks/${targetId}/dependencies`, "POST", workRw, {
        blocker_id: baseId,
        from_version: 6,
      });
      // Refused self-dependency + redundant dep (should NOT appear as SSE operation frames)
      await ctx.request(`/profiles/work/tasks/${targetId}/dependencies`, "POST", workRw, {
        blocker_id: targetId,
        from_version: 7,
      });
      await ctx.request(`/profiles/work/tasks/${targetId}/dependencies`, "POST", workRw, {
        blocker_id: baseId,
        from_version: 7,
      });
      await ctx.request(
        `/profiles/work/tasks/${targetId}/dependencies/remove`,
        "POST",
        workRw,
        { blocker_id: baseId, from_version: 7 },
      );

      // Foreign committed write on play + invalid rejected write on work
      await ctx.request("/profiles/play/tasks", "POST", playRw, { title: "Play foreign task" });
      await ctx.request("/profiles/work/tasks", "POST", workRw, { title: "   " });

      // Recurring TaskCompleted, TaskReopened, TaskCancelled
      const recRes = await ctx.request("/profiles/work/series", "POST", workRw, {
        task: { title: "Recurring SSE" },
        recurrence: { dtstart: { kind: "date", date: "2026-06-01" }, rrule: "FREQ=DAILY", exdate: [] },
      });
      const recId = (recRes.body as { id: string }).id;
      await ctx.request(`/profiles/work/tasks/${recId}/transition`, "POST", workRw, {
        from_version: 1,
        action: "complete",
      });
      await ctx.request(`/profiles/work/tasks/${recId}/transition`, "POST", workRw, {
        from_version: 2,
        action: "reopen",
      });
      await ctx.request(`/profiles/work/tasks/${recId}/transition`, "POST", workRw, {
        from_version: 3,
        action: "cancel",
      });

      // TaskEdited revertable -> TaskReverted (and copy cross-profile -> copied_from + TaskMovedOut / TaskMovedIn)
      const moveSeed = await ctx.request("/profiles/work/tasks", "POST", workRw, {
        title: "Move candidate",
      });
      const moveId = (moveSeed.body as { id: string }).id;
      await ctx.request(`/profiles/work/tasks/${moveId}/copy`, "POST", workRw, {
        from_version: 1,
        destination_profile: "play",
      });
      await ctx.request(`/profiles/work/tasks/${moveId}/move`, "POST", workRw, {
        from_version: 1,
        destination_profile: "play",
      });

      const revSeed = await ctx.request("/profiles/work/tasks", "POST", workRw, {
        title: "Before revert SSE",
      });
      const revId = (revSeed.body as { id: string }).id;
      const revEdit = await ctx.request(`/profiles/work/tasks/${revId}`, "PATCH", workRw, {
        from_version: 1,
        changes: { title: "Edited revert SSE" },
      });
      const revEditHist = await ctx.request(`/profiles/work/tasks/${revId}/history`, "GET", workRw);
      const editSeq =
        (Array.isArray(revEditHist.body)
          ? (revEditHist.body as { seq?: number; event?: { kind?: string } }[]).find(
              (e) => e.event?.kind === "TaskEdited",
            )?.seq
          : undefined) ?? (revEdit.body as { operation_position?: { seq?: number } }).operation_position?.seq ?? 0;
      await ctx.request(`/profiles/work/tasks/${revId}/revert`, "POST", workRw, {
        from_version: 2,
        seq: editSeq,
      });

      // TaskDeleted + TaskPurged -> TaskHistoryRedacted
      await ctx.request(`/profiles/work/tasks/${revId}?from_version=3`, "DELETE", workRw);
      await ctx.request(`/profiles/work/tasks/${revId}/purge`, "POST", owner, {
        from_version: 4,
      });

      // Delivery fence
      await ctx.request("/profiles/work/tasks", "POST", workRw, { title: "Fence work end" });

      const workBatch = await workOpen.stream.readUntil(
        (f) => f.event === "operation" && JSON.stringify(f.data).includes("Fence work end"),
        128,
      );
      await workOpen.stream.close();
      await absentOpen.stream.close();

      // Verify raw SSE TaskCreated + 2 edits + absence of foreign/rejected ops + purge redaction
      const rawCheck = verifySseRawTaskVersions(workBatch.frames, targetId);
      const opKinds = new Set<string>();
      let sawRejectedLeak = false;
      let sawForeignLeak = false;
      let sawRawPurgeLeak = false;
      let sawRedacted = false;
      for (const f of workBatch.frames) {
        if (f.event !== "operation") continue;
        const d = f.data as { kind?: string; event?: { kind?: string; original_kind?: string }; profile_id?: string };
        const s = JSON.stringify(f.data);
        if (s.includes("TaskAttemptRejected") || s.includes("rejected")) sawRejectedLeak = true;
        if (s.includes("Play foreign task")) sawForeignLeak = true;
        if (d.event?.kind === "TaskPurged" || s.includes("Before revert SSE") || s.includes("Edited revert SSE")) {
          sawRawPurgeLeak = true;
        }
        if (d.event?.kind === "TaskHistoryRedacted") {
          sawRedacted = true;
        }
        if (d.event?.kind) opKinds.add(d.event.kind);
      }

      invariants.push({
        id: "sse-raw-task-version-create-2edits",
        passed: rawCheck.ok,
        detail: rawCheck.failures.join("; ") || "ok",
      });
      invariants.push({
        id: "sse-scope-no-rejected-no-foreign-redacted-purge",
        passed: !sawRejectedLeak && !sawForeignLeak && !sawRawPurgeLeak && sawRedacted,
        detail: `rejectedLeak=${sawRejectedLeak} foreignLeak=${sawForeignLeak} rawPurgeLeak=${sawRawPurgeLeak} sawRedacted=${sawRedacted} kinds=[${[...opKinds].sort().join(",")}]`,
      });

      sse.push(
        buildSseObs("work-event-stream", workOpen.stream.status, workOpen.stream.headers, workBatch.frames, workBatch.ended),
      );

      // Replay from first operation id -> strictly increasing IDs, no duplicates
      const firstOpId = workBatch.frames.find((f) => f.event === "operation")?.id;
      if (firstOpId) {
        const replayConn = await ctx.openSse("/profiles/work/events", workRw, {
          "Last-Event-ID": firstOpId,
        });
        assert.equal(replayConn.kind, "stream");
        const replayData = await replayConn.stream.readUntil(
          (f) => f.event === "operation" && JSON.stringify(f.data).includes("Fence work end"),
          128,
        );
        await replayConn.stream.close();
        const replayOps = replayData.frames.filter((f) => f.event === "operation");
        const replayIds = replayOps.map((f) => Number(f.id));
        const strictlyIncreasing = replayIds.every(
          (id, idx) => idx === 0 || id > (replayIds[idx - 1] ?? -1),
        );
        invariants.push({
          id: "sse-replay-last-event-id-increasing",
          passed: !replayIds.includes(Number(firstOpId)) && strictlyIncreasing && replayIds.length > 0,
          detail: `firstId=${firstOpId} count=${replayIds.length} increasing=${strictlyIncreasing}`,
        });
      }

      // 3. sse.replay.terminal: delete play while playOpen is active, then commit work -> clean close
      const delPlay = await ctx.request("/profiles/play", "DELETE", owner, {
        with_tasks: true,
        dry_run: false,
      });
      assert.equal(delPlay.status, 200);
      await ctx.request("/profiles/work/tasks", "POST", workRw, { title: "After play delete" });
      const playFrames: SseFrameObservation[] = [];
      let playEnded = false;
      for (let i = 0; i < 32; i++) {
        const next = await playOpen.stream.readNext();
        if (next === null) {
          playEnded = true;
          break;
        }
        playFrames.push(next);
      }
      await playOpen.stream.close();
      invariants.push({
        id: "sse-play-terminal-close",
        passed: playEnded,
        detail: `frames=${playFrames.length} ended=${playEnded}`,
      });
      sse.push(
        buildSseObs("play-terminal-stream", playOpen.stream.status, playOpen.stream.headers, playFrames, playEnded),
      );

      // 4. Phase 5b: sse.event.reminderfired (instant ~2.5s vs date-only non-fire)
      const remStreamOpen = await ctx.openSse("/profiles/work/events", owner, {}, 12_000);
      assert.equal(remStreamOpen.kind, "stream");
      assert.equal((await remStreamOpen.stream.readNext())?.event, "ready");
      const drainBefore = await remStreamOpen.stream.readUntil(
        (f) => f.event === "operation" && JSON.stringify(f.data).includes("After play delete"),
        128,
      );
      void drainBefore;

      const fireAt = new Date(Date.now() + 2_500).toISOString();
      const instantTask = await ctx.request("/profiles/work/tasks", "POST", owner, {
        title: "Reminder instant task",
        due_at: { kind: "instant", utc: fireAt, time_zone: "UTC" },
      });
      const instantId = (instantTask.body as { id: string }).id;

      const todayDate = new Date().toISOString().slice(0, 10);
      const dateOnlyTask = await ctx.request("/profiles/work/tasks", "POST", owner, {
        title: "Reminder date-only task",
        due_at: { kind: "date", date: todayDate },
      });
      const dateOnlyId = (dateOnlyTask.body as { id: string }).id;

      const remCollected = await remStreamOpen.stream.readUntil(
        (f) => f.event === "ReminderFired",
        32,
      );
      await remStreamOpen.stream.close();

      const firedFrames = remCollected.frames.filter((f) => f.event === "ReminderFired");
      const firedPayload = firedFrames[0]?.data as {
        task_id?: string;
        due_at?: unknown;
        task_version?: number;
        title?: string;
      } | undefined;
      const dateOnlyFired = remCollected.frames.some(
        (f) => f.event === "ReminderFired" && JSON.stringify(f.data).includes(dateOnlyId),
      );
      invariants.push({
        id: "sse-reminderfired-instant-only",
        passed:
          firedFrames.length >= 1 &&
          firedPayload?.task_id === instantId &&
          firedPayload?.title === "Reminder instant task" &&
          firedPayload?.task_version === 1 &&
          firedPayload?.due_at !== undefined &&
          !dateOnlyFired,
        detail: `fired=${firedFrames.length} task=${String(firedPayload?.task_id)} dateOnlyFired=${dateOnlyFired}`,
      });
      sse.push(
        buildSseObs(
          "reminder-stream",
          remStreamOpen.stream.status,
          remStreamOpen.stream.headers,
          firedFrames,
          remCollected.ended,
        ),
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

const candidate = await runSide("candidate", args.candidateDir, signal, groups, ports);
const rewrite = await runSide("rewrite", args.rewriteDir, signal, groups, ports);

finalizeBatchPair(args, initialDigests, candidate, rewrite, groups, ports);
