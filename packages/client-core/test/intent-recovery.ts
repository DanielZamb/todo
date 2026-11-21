import { RequestNotSent } from "../src/index.ts";
import {
  afterDecode,
  editDraft,
  generation,
  heldReply,
  original,
  position,
  reply,
  submit,
  target,
  writeTrace,
} from "./intent-fixture.ts";
import { latch } from "./latch.ts";
import { event } from "./patch-wires.ts";
import {
  delta,
  frame,
  full,
  home,
  newCursor,
  oldCursor,
  openFeed,
  refuse,
  reset,
  type SyncCase,
  setup,
  snapshotAt,
  task,
} from "./sync-fixture.ts";

const unknown = {
  kind: "unknown",
  code: "write_outcome_unknown",
  reason:
    "The server may have applied this command. Inspect History before retrying.",
  recovery: { kind: "history", task: "draft" },
};

export const replacement: SyncCase = async (check, bind) => {
  for (const [nextGeneration, nextSeq, expected] of [
    ["G", 15, "settled"],
    ["G", 11, "pending"],
    ["restored", 15, "unknown"],
  ] as const) {
    const known = heldReply();
    const late = heldReply();
    const bootstrap = heldReply();
    const decoded = latch<void>();
    const before = openFeed(
      frame(full({ generation, seq: 11, tasks: [original] })),
    );
    const after = openFeed(
      frame(
        full({
          generation: nextGeneration,
          seq: nextSeq,
          cursor: newCursor,
          tasks: [task("kept")],
        }),
      ),
    );
    const { sync, requests } = setup(
      [before.respond, known.serve, late.serve, bootstrap.serve],
      {},
      bind,
      (sample, trace) => {
        if (sample.stage === "decode" && trace === writeTrace)
          decoded.resolve();
      },
    );
    try {
      await snapshotAt(sync, oldCursor);
      const covered = submit(sync, { trace: writeTrace });
      const completed: string[] = [];
      void covered.result.then(({ kind }) => completed.push(kind));
      const unmatchable = submit(sync);
      let lateCompleted = false;
      void unmatchable.result.then(() => {
        lateCompleted = true;
      });
      await Promise.all([known.started, late.started]);
      known.release(reply(12));
      await afterDecode(decoded.promise);
      const old = sync.getScope();
      if (!old) throw new Error("Expected a synced Profile scope");
      const duringReset: number[][] = [];
      sync.subscribe(() => {
        if (sync.getSnapshot() === null)
          duringReset.push(sync.getPendingIntents().map(({ id }) => id));
      });
      before.send(
        reset(nextGeneration === "G" ? "replay_expired" : "generation_changed"),
      );
      await afterDecode(bootstrap.started.then(() => {}));
      check(lateCompleted, false);
      bootstrap.release(after.respond());
      await snapshotAt(sync, newCursor);
      check(duringReset, [[]]);
      if (expected === "pending") {
        check(
          [sync.getSnapshot()?.through, sync.getPendingIntents(), completed],
          [{ generation: "G", seq: 11 }, [{ id: 1, task: "draft" }], []],
        );
        after.send(
          frame(
            delta({
              cursor: "caught-up-12",
              predecessor: newCursor,
              through: position(12),
            }),
          ),
        );
        await snapshotAt(sync, "caught-up-12");
      }
      check(sync.getPendingIntents(), []);
      check(
        await covered.result,
        expected !== "unknown"
          ? {
              kind: "settled",
              operation_position: { generation: "G", seq: 12 },
              trace: writeTrace,
            }
          : unknown,
      );
      check(completed, [expected === "unknown" ? "unknown" : "settled"]);
      check(await unmatchable.result, unknown);
      late.release(reply(14));
      const stale = old.submitIntent(editDraft);
      check(sync.getPendingIntents(), []);
      check(await stale.result, { kind: "stale_scope" });
      check([...(sync.getSnapshot()?.tasks.keys() ?? [])], ["kept"]);
      check(
        requests.map(([method]) => method),
        ["GET", "PATCH", "PATCH", "GET"],
      );
    } finally {
      known.release(reply(12));
      late.release(reply(14));
      sync.stop();
      await sync.done;
    }
  }
};

export const terminal: SyncCase = async (check, bind) => {
  const before = openFeed(
    frame(full({ generation, seq: 11, tasks: [original] })),
  );
  const late = heldReply();
  const { sync } = setup([before.respond, late.serve], {}, bind);
  try {
    await snapshotAt(sync, oldCursor);
    const old = sync.getScope();
    if (!old) throw new Error("Expected a synced Profile scope");
    const write = submit(sync);
    await late.started;
    before.send(event("upgrade", {}));
    const failure = await sync.done.catch((error: unknown) => error);
    check(
      failure instanceof Error && "code" in failure && failure.code,
      "incompatible_contract",
    );
    check(sync.getPendingIntents(), []);
    check(await write.result, unknown);
    check(sync.getSnapshot()?.cursor, oldCursor);
    check(sync.getScope(), null);
    check(await old.submitIntent(editDraft).result, { kind: "stale_scope" });
  } finally {
    late.release(reply(12));
    sync.stop();
    await sync.done.catch(() => {});
  }
};

export const refusalAndLoss: SyncCase = async (check, bind) => {
  const initial = openFeed(
    frame(full({ generation, seq: 11, tasks: [original] })),
  );
  const current = task(target, undefined, { title: "Latest Task" });
  const conflict = {
    _tag: "Conflict",
    latest: { ...current, version: 2 },
    exit_code: 4,
    exit_meaning: "Conflict",
  };
  const { sync, requests } = setup(
    [
      initial.respond,
      refuse(409, conflict),
      refuse(422, {
        _tag: "InvalidTask",
        exit_code: 2,
        exit_meaning: "validation or usage",
        message: "Title is required",
      }),
      () => {
        throw new Error("Response lost after dispatch");
      },
      () => {
        throw new RequestNotSent();
      },
      refuse(200, original),
    ],
    {},
    bind,
  );
  try {
    const committed = await snapshotAt(sync, oldCursor);
    const forbidden = await submit(sync).result;
    check(forbidden.kind, "refused");
    if (forbidden.kind !== "refused") throw new Error("Expected a Conflict");
    check(
      [
        forbidden.reason,
        forbidden.current?.version,
        forbidden.current?.title,
        forbidden.refusal.status,
      ],
      [
        "The Task Version is stale. Review the current Task before making another edit.",
        2,
        "Latest Task",
        409,
      ],
    );
    check(
      requests.map(([method]) => method),
      ["GET", "PATCH"],
    );
    check(sync.getSnapshot() === committed, true);
    const invalid = await submit(sync).result;
    check(invalid.kind === "refused" && [invalid.reason, invalid.current], [
      "Title is required",
      null,
    ]);
    check(await submit(sync).result, unknown);
    const notSent = await submit(sync).result;
    check(notSent.kind === "failed" && notSent.error.code, "server_required");
    check(await submit(sync).result, unknown);
    check(sync.getPendingIntents(), []);
    check(
      requests.map(([method]) => method),
      ["GET", "PATCH", "PATCH", "PATCH", "PATCH", "PATCH"],
    );
    check(sync.getSnapshot()?.tasks.get(target)?.title, "draft");
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const oldScope: SyncCase = async (check, bind) => {
  const before = openFeed(
    frame(full({ generation, seq: 11, tasks: [original] })),
  );
  const late = heldReply();
  const after = openFeed(
    frame(
      full({
        profile: home,
        cursor: newCursor,
        seq: 13,
        tasks: [task("home-only", home.id)],
      }),
    ),
  );
  const { sync, client, requests, observations } = setup(
    [before.respond, late.serve, after.respond],
    {},
    bind,
  );
  try {
    await snapshotAt(sync, oldCursor);
    const old = sync.getScope();
    if (!old) throw new Error("Expected a synced Profile scope");
    const write = submit(sync);
    await late.started;
    const next = client.syncProfile({
      profile: home.id,
      credential: "new-session",
    });
    try {
      check(
        [sync.getSnapshot(), sync.getPendingIntents(), sync.getScope()],
        [null, [], null],
      );
      await snapshotAt(next, newCursor);
      late.release(reply(12));
      check(await write.result, { kind: "stale_scope" });
      check(await old.submitIntent(editDraft).result, { kind: "stale_scope" });
      check(
        observations.map((view) => view?.cursor ?? null),
        [oldCursor, oldCursor, null],
      );
      check(
        [
          next.getSnapshot()?.profile_id,
          [...(next.getSnapshot()?.tasks.keys() ?? [])],
          next.getPendingIntents(),
        ],
        ["home", ["home-only"], []],
      );
      check(
        requests.map(([method, path, , auth]) => [method, path, auth]),
        [
          ["GET", "/profiles/work/patches", "Bearer surviving-session"],
          ["PATCH", "/profiles/work/tasks/draft", "Bearer surviving-session"],
          ["GET", "/profiles/home/patches", "Bearer new-session"],
        ],
      );
    } finally {
      next.stop();
      await next.done;
    }
  } finally {
    late.release(reply(12));
    sync.stop();
    await sync.done;
  }
};
