import type { SpanSample } from "@todo/profiler";
import { event } from "./patch-wires.ts";
import {
  delta,
  failure,
  feed,
  frame,
  full,
  newCursor,
  notFound,
  oldCursor,
  openFeed,
  patchRequest,
  refuse,
  reset,
  type SyncCase,
  setup,
  snapshotAt,
  task,
  unauthorized,
} from "./sync-fixture.ts";

export const purgeAndRestore: SyncCase = async (check, bind) => {
  const afterRestore = "after-restore";
  const afterPurge = "after-purge";
  const spans: SpanSample[] = [];
  const original = openFeed(frame(full()));
  const restored = openFeed(
    frame(
      full({
        cursor: afterRestore,
        generation: "restore-28",
        seq: 4,
        tasks: [task("restored")],
      }),
    ),
  );
  const purged = openFeed(
    frame(
      full({
        cursor: afterPurge,
        generation: "restore-28",
        seq: 5,
        tasks: [task("kept")],
      }),
    ),
  );
  const { sync, requests, observations } = setup(
    [original.respond, restored.respond, purged.respond],
    {},
    bind,
    (span) => spans.push(span),
  );
  try {
    await snapshotAt(sync, oldCursor);
    const before = sync.getScope();
    if (!before) throw new Error("Missing original scope");
    const fences: boolean[] = [];
    sync.subscribe(() => {
      if (sync.getSnapshot() === null) fences.push(before.commit(() => {}));
    });
    original.send(reset("generation_changed"));
    const restoredView = await snapshotAt(sync, afterRestore);
    restored.send(reset("generation_changed"));
    await snapshotAt(sync, afterPurge);
    check(requests, [patchRequest(), patchRequest(), patchRequest()]);
    check(fences, [false, false]);
    check(
      observations.map(
        (view) =>
          view && {
            cursor: view.cursor,
            through: view.through,
            tasks: [...view.tasks.keys()],
          },
      ),
      [
        {
          cursor: oldCursor,
          through: { generation: "initial", seq: 7 },
          tasks: ["old"],
        },
        null,
        {
          cursor: afterRestore,
          through: { generation: "restore-28", seq: 4 },
          tasks: ["restored"],
        },
        null,
        {
          cursor: afterPurge,
          through: { generation: "restore-28", seq: 5 },
          tasks: ["kept"],
        },
      ],
    );
    check(restoredView.through, { generation: "restore-28", seq: 4 });
    check(
      spans
        .filter((span) => span.stage.startsWith("sync_"))
        .map((span) => [
          span.stage,
          span.outcome,
          "metadata" in span ? span.metadata : undefined,
        ]),
      [
        ["sync_bootstrap", "completed", undefined],
        ["sync_reset", "completed", { reset_reason: "generation_changed" }],
        ["sync_bootstrap", "completed", undefined],
        ["sync_reset", "completed", { reset_reason: "generation_changed" }],
        ["sync_bootstrap", "completed", undefined],
      ],
    );
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const restartCoverage: SyncCase = async (check, bind) => {
  const initialWire = frame(full());
  const patch = delta();
  const replacement = full({ cursor: newCursor, seq: 8 });
  const covered = setup(
    [feed(initialWire), openFeed(frame(patch)).respond],
    {},
    bind,
  );
  const uncovered = setup(
    [
      feed(initialWire),
      feed(reset("replay_expired")),
      openFeed(frame(replacement)).respond,
    ],
    {},
    bind,
  );
  try {
    const replay = await snapshotAt(covered.sync, newCursor);
    const bootstrap = await snapshotAt(uncovered.sync, newCursor);
    check(covered.requests, [patchRequest(), patchRequest(oldCursor)]);
    check(uncovered.requests, [
      patchRequest(),
      patchRequest(oldCursor),
      patchRequest(),
    ]);
    check(
      covered.observations.map((view) => view?.cursor ?? null),
      [oldCursor, newCursor],
    );
    check(
      uncovered.observations.map((view) => view?.cursor ?? null),
      [oldCursor, null, newCursor],
    );
    check(replay, bootstrap);
  } finally {
    covered.sync.stop();
    uncovered.sync.stop();
    await Promise.all([covered.sync.done, uncovered.sync.done]);
  }
};

export const invalidCursor: SyncCase = async (check, bind) => {
  const replacement = full({
    cursor: newCursor,
    seq: 13,
    tasks: [task("new-key")],
  });
  const { sync, requests, observations } = setup(
    [
      feed(frame(full())),
      feed(reset("cursor_invalid")),
      openFeed(frame(replacement)).respond,
    ],
    {},
    bind,
  );
  try {
    check([...(await snapshotAt(sync, newCursor)).tasks.keys()], ["new-key"]);
    check(
      observations.map((view) => view?.cursor ?? null),
      [oldCursor, null, newCursor],
    );
    check(requests, [patchRequest(), patchRequest(oldCursor), patchRequest()]);
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const eofAndNetwork: SyncCase = async (check, bind) => {
  let drops = 0;
  // In the loopback runner a terminated connection can surface as clean EOF.
  const failNetwork = async () => {
    throw new TypeError("Network unavailable");
  };
  const readFailure = bind ? feed() : failNetwork;
  const { sync, requests, observations } = setup(
    [
      feed(frame(full())),
      feed(),
      readFailure,
      openFeed(frame(delta())).respond,
    ],
    { onCredentialRejected: () => drops++ },
    bind,
  );
  try {
    const view = await snapshotAt(sync, newCursor);
    check([...view.tasks.keys()], ["old"]);
    check(requests, [
      patchRequest(),
      patchRequest(oldCursor),
      patchRequest(oldCursor),
      patchRequest(oldCursor),
    ]);
    check(
      observations.map((view) => view?.cursor ?? null),
      [oldCursor, newCursor],
    );
    check(drops, 0);
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const revokeOnReconnect: SyncCase = async (check, bind) => {
  let drops = 0;
  const { sync, requests, observations } = setup(
    [feed(frame(full())), feed(), unauthorized],
    { onCredentialRejected: () => drops++ },
    bind,
  );
  try {
    check(await failure(sync), "auth_required");
    check(drops, 1);
    check(requests, [
      patchRequest(),
      patchRequest(oldCursor),
      patchRequest(oldCursor),
    ]);
    check(
      observations.map((view) => view?.cursor ?? null),
      [oldCursor, null],
    );
    check(sync.getScope(), null);
  } finally {
    sync.stop();
  }
};

export const uncertainAuth: SyncCase = async (check, bind) => {
  for (const [responses, code] of [
    [[unauthorized], "auth_required"],
    [
      [feed(frame(full())), refuse(401, { error: "Bad gateway" })],
      "invalid_response",
    ],
    [[feed(frame(full())), notFound], 404],
  ] as const) {
    let drops = 0;
    const { sync, requests, observations } = setup(
      responses,
      {
        onCredentialRejected: () => drops++,
        selectProfile: async () => {
          throw new Error("Unexpected discovery");
        },
      },
      bind,
    );
    try {
      check(await failure(sync), code);
      check(drops, 0);
      check(
        requests,
        responses.length === 1
          ? [patchRequest()]
          : [patchRequest(), patchRequest(oldCursor)],
      );
      check(
        observations.map((view) => view?.cursor),
        responses.length === 1 ? [] : [oldCursor],
      );
    } finally {
      sync.stop();
    }
  }
};

export const incompatible: SyncCase = async (check, bind) => {
  const undeclared = event(
    "upgrade",
    delta({ cursor: "unpublished" }),
    "unpublished",
  );
  const { sync, requests, observations } = setup(
    [feed(frame(full()), undeclared, frame(delta()))],
    {},
    bind,
  );
  try {
    check(await failure(sync), "incompatible_contract");
    check(requests, [patchRequest()]);
    check(
      observations.map((view) => view?.cursor),
      [oldCursor],
    );
    check(sync.getSnapshot()?.cursor, oldCursor);
  } finally {
    sync.stop();
  }
};
