import { TaskId } from "@todo/domain";
import type { TodoHttpApi } from "../src/index.ts";
import {
  afterDecode,
  generation,
  heldReply,
  original,
  position,
  target,
} from "./intent-fixture.ts";
import { latch } from "./latch.ts";
import {
  delta,
  frame,
  full,
  oldCursor,
  openFeed,
  refuse,
  type SyncCase,
  setup,
  snapshotAt,
  task,
} from "./sync-fixture.ts";

const made = TaskId.make("created-by-series");

// Create Series targets the Task being edited and returns a NEW Task.
function createFromDraft(
  api: TodoHttpApi,
  profile: typeof original.profile_id,
) {
  return api.tasks.createSeries({
    params: { profile },
    payload: {
      task: { title: "Weekly review" },
      recurrence: {
        dtstart: { kind: "date", date: "2026-11-22" },
        rrule: "FREQ=DAILY",
        exdate: [],
      },
    } as never,
  });
}

const createdReply = (seq: number) =>
  refuse(200, {
    ...task(made, undefined, { title: "Weekly review" }),
    operation_position: position(seq),
  })();

// The settled outcome names the Task the write created, and only once the local
// snapshot covers the write's position, so the Task is already there.
export const createdTask: SyncCase = async (check, bind) => {
  for (const order of ["reply first", "patch first"] as const) {
    const write = heldReply();
    const decoded = latch<void>();
    const feed = openFeed(
      frame(full({ generation, seq: 10, tasks: [original] })),
    );
    const { sync } = setup([feed.respond, write.serve], {}, bind, (sample) => {
      if (sample.stage === "decode") decoded.resolve();
    });
    const pushPatch = () => {
      feed.send(
        frame(
          delta({
            cursor: "own-12",
            predecessor: oldCursor,
            through: position(12),
            tasks: { upserted: [task(made)], removed: [] },
          }),
        ),
      );
      return snapshotAt(sync, "own-12");
    };
    try {
      await snapshotAt(sync, oldCursor);
      const scope = sync.getScope();
      if (!scope) throw new Error("Expected a synced Profile scope");
      const intent = scope.submitIntent(createFromDraft, { task: target });
      await write.started;
      if (order === "patch first") await pushPatch();
      write.release(createdReply(12));
      await afterDecode(decoded.promise);
      if (order === "reply first") {
        check(sync.getPendingIntents(), [{ id: 1, task: "draft" }]);
        check(sync.getSnapshot()?.tasks.has(made), false);
        await pushPatch();
      }
      const outcome = await intent.result;
      check(outcome, {
        kind: "settled",
        operation_position: position(12),
        created: made,
      });
      check([order, sync.getSnapshot()?.tasks.has(made)], [order, true]);
      check(sync.getPendingIntents(), []);
    } finally {
      write.release(createdReply(12));
      sync.stop();
      await sync.done;
    }
  }
};
