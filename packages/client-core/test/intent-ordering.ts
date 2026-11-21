import type { RequestTrace } from "../src/index.ts";
import {
  afterDecode,
  generation,
  heldReply,
  openingTrace,
  original,
  position,
  reply,
  submit,
  target,
  writeTrace,
} from "./intent-fixture.ts";
import { latch } from "./latch.ts";
import {
  delta,
  frame,
  full,
  nextClock,
  oldCursor,
  openFeed,
  type SyncCase,
  setup,
  snapshotAt,
  task,
} from "./sync-fixture.ts";

export const ordering: SyncCase = async (check, bind) => {
  const first = heldReply();
  const second = heldReply();
  const firstDecoded = latch<void>();
  const secondDecoded = latch<void>();
  const lateTrace = { ...writeTrace };
  const originalCut = full({ generation, seq: 10, tasks: [original] });
  const feed = openFeed(frame(originalCut));
  const spans: [string, RequestTrace | undefined][] = [];
  const { sync, requests } = setup(
    [feed.respond, first.serve, second.serve],
    { trace: openingTrace },
    bind,
    (sample, trace) => {
      spans.push([sample.stage, trace]);
      if (sample.stage === "decode" && trace === writeTrace)
        firstDecoded.resolve();
      if (sample.stage === "decode" && trace === lateTrace)
        secondDecoded.resolve();
    },
  );
  const publications: [string | undefined, number[], string | undefined][] = [];
  const stop = sync.subscribe(() =>
    publications.push([
      sync.getSnapshot()?.cursor,
      sync.getPendingIntents().map(({ id }) => id),
      sync.getSnapshot()?.tasks.get(target)?.title,
    ]),
  );
  try {
    const initial = await snapshotAt(sync, oldCursor);
    const a = submit(sync, { trace: writeTrace });
    check(sync.getPendingIntents(), [{ id: 1, task: "draft" }]);
    check(sync.getSnapshot() === initial, true);
    const b = submit(sync, { trace: lateTrace });
    check(
      sync.getPendingIntents().map(({ id }) => id),
      [1, 2],
    );
    const [firstRequest] = await Promise.all([first.started, second.started]);
    check(firstRequest.headers.get("x-todo-trace"), writeTrace.trace_id);
    let completions = 0;
    void a.result.then(() => completions++);
    first.release(reply(12));
    await afterDecode(firstDecoded.promise);

    await push("remote-11", oldCursor, 11, {
      tasks: {
        upserted: [task(target, undefined, { title: "Remote edit" })],
        removed: [],
      },
    });
    check(
      sync.getPendingIntents().map(({ id }) => id),
      [1, 2],
    );
    await push("rollover-11", "remote-11", 11, {
      view_clock: nextClock,
      catalog: full({ tasks: [original], view_clock: nextClock }).catalog,
    });
    check([sync.getSnapshot()?.view_clock.day, completions], ["2026-11-22", 0]);
    check(
      sync.getPendingIntents().map(({ id }) => id),
      [1, 2],
    );

    const tables = sync.getSnapshot()?.tasks;
    const viaEmpty = await push("empty-12", "rollover-11", 12);
    check(viaEmpty.tasks === tables, true);
    check(sync.getPendingIntents(), [{ id: 2, task: "draft" }]);
    check(await a.result, {
      kind: "settled",
      operation_position: { generation: "G", seq: 12 },
      trace: writeTrace,
    });
    check(viaEmpty.tasks.get(target)?.title, "Remote edit");

    await push("own-13", "empty-12", 13, {
      tasks: {
        upserted: [task(target, undefined, { title: "Committed edit" })],
        removed: [],
      },
    });
    check(
      sync.getPendingIntents().map(({ id }) => id),
      [2],
    );
    second.release(reply(13));
    await afterDecode(secondDecoded.promise);
    check(sync.getPendingIntents(), []);
    check(await b.result, {
      kind: "settled",
      operation_position: { generation: "G", seq: 13 },
      trace: lateTrace,
    });
    await push("later-14", "own-13", 14);
    check(completions, 1);
    check(publications, [
      [oldCursor, [], "draft"],
      [oldCursor, [1], "draft"],
      [oldCursor, [1, 2], "draft"],
      ["remote-11", [1, 2], "Remote edit"],
      ["rollover-11", [1, 2], "Remote edit"],
      ["empty-12", [2], "Remote edit"],
      ["own-13", [2], "Committed edit"],
      ["own-13", [], "Committed edit"],
      ["later-14", [], "Committed edit"],
    ]);
    check(
      spans.filter(([stage]) => stage === "sync_patch"),
      [
        ["sync_patch", undefined],
        ["sync_patch", undefined],
        ["sync_patch", writeTrace],
        ["sync_patch", undefined],
        ["sync_patch", undefined],
      ],
    );
    check(
      requests.map(([method, , , auth]) => [method, auth]),
      [
        ["GET", "Bearer surviving-session"],
        ["PATCH", "Bearer surviving-session"],
        ["PATCH", "Bearer surviving-session"],
      ],
    );
  } finally {
    first.release(reply(12));
    second.release(reply(13));
    stop();
    sync.stop();
    await sync.done;
  }

  function push(
    cursor: string,
    predecessor: string,
    seq: number,
    changes = {},
  ) {
    feed.send(
      frame(delta({ cursor, predecessor, through: position(seq), ...changes })),
    );
    return snapshotAt(sync, cursor);
  }
};
