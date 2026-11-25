import assert from "node:assert/strict";
import {
  type BatchInvariantCheck,
  isRecord,
  type SseStreamObservation,
} from "../src/m71-offer8-model.ts";
import { buildSseObs, type SideHarnessContext } from "./m71-pair-runtime.ts";

/** Executes the Phase 5b instant-vs-date-only SSE reminder parity check. */
export async function runReminderFiredCheck(
  ctx: SideHarnessContext,
  owner: string,
  sse: SseStreamObservation[],
  invariants: BatchInvariantCheck[],
): Promise<void> {
  const remStreamOpen = await ctx.openSse(
    "/profiles/work/events",
    owner,
    {},
    12_000,
  );
  assert.equal(remStreamOpen.kind, "stream");
  assert.equal((await remStreamOpen.stream.readNext())?.event, "ready");
  const drainBefore = await remStreamOpen.stream.readUntil(
    (f) =>
      f.event === "operation" &&
      JSON.stringify(f.data).includes("After play delete"),
    128,
  );
  void drainBefore;

  // Fixed past instant fires deterministically on the next 1s scheduler tick (zero clock drift).
  const instantTask = await ctx.request("/profiles/work/tasks", "POST", owner, {
    title: "Reminder instant task",
    due_at: {
      kind: "instant",
      utc: "2026-11-20T10:05:00Z",
      time_zone: "Pacific/Kiritimati",
    },
  });
  assert.equal(instantTask.status, 200);
  const instantId = (instantTask.body as { id: string }).id;

  const dateOnlyTask = await ctx.request(
    "/profiles/work/tasks",
    "POST",
    owner,
    {
      title: "Reminder date-only task",
      due_at: { kind: "date", date: "2026-11-20" },
    },
  );
  assert.equal(dateOnlyTask.status, 200);
  const dateOnlyId = (dateOnlyTask.body as { id: string }).id;

  const isReminderOp = (frame: {
    readonly event: string;
    readonly data: unknown;
  }) =>
    frame.event === "operation" &&
    isRecord(frame.data) &&
    isRecord(frame.data.event) &&
    frame.data.event.kind === "ReminderFired";

  const remCollected = await remStreamOpen.stream.readUntil(isReminderOp, 32);
  await remStreamOpen.stream.close();

  const firedFrames = remCollected.frames.filter(isReminderOp);
  const firstOp = firedFrames[0]?.data as
    | {
        actor?: string;
        event?: {
          kind?: string;
          task_id?: string;
          due_at?: unknown;
          task_version?: number;
          title?: string;
        };
      }
    | undefined;
  const ev = firstOp?.event;
  const dateOnlyFired = remCollected.frames.some(
    (f) => isReminderOp(f) && JSON.stringify(f.data).includes(dateOnlyId),
  );
  invariants.push({
    id: "sse-reminderfired-instant-only",
    passed:
      firedFrames.length >= 1 &&
      firstOp?.actor === "scheduler" &&
      ev?.task_id === instantId &&
      ev?.title === "Reminder instant task" &&
      ev?.task_version === 1 &&
      ev?.due_at !== undefined &&
      !dateOnlyFired,
    detail: `fired=${firedFrames.length} actor=${String(firstOp?.actor)} task=${String(ev?.task_id)} dateOnlyFired=${dateOnlyFired}`,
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
}
