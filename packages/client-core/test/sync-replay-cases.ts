import { Version } from "@todo/domain";
import {
  DiagnosticActionId,
  DiagnosticRequestId,
  DiagnosticTraceId,
  type SpanSample,
  traceHeaders,
} from "@todo/profiler";
import {
  dependencyKey,
  type ProfileSnapshot,
  type RequestTrace,
} from "../src/index.ts";
import { latch } from "./latch.ts";
import {
  beforeClock,
  delta,
  edge,
  failure,
  feed,
  frame,
  full,
  home,
  newCursor,
  nextClock,
  now,
  oldCursor,
  openFeed,
  patchRequest,
  refuse,
  type SyncCase,
  setup,
  snapshotAt,
  task,
} from "./sync-fixture.ts";

export const replay: SyncCase = async (check, bind) => {
  const a = task("a");
  const b = task("b");
  const c = task("c");
  const dependsOnA = edge("b", "a");
  const dependsOnB = edge("c", "b");
  const changedB = task("b", undefined, {
    title: "B freed",
    version: Version.make(2),
  });
  const before = full({ tasks: [a, b, c], dependencies: [dependsOnA] });
  const after = full({
    tasks: [changedB, c],
    dependencies: [dependsOnB],
    cursor: newCursor,
    seq: 8,
  });
  const patch = delta({
    tasks: { upserted: [changedB], removed: [a.id] },
    dependencies: { added: [dependsOnB], removed: [dependsOnA] },
    graph: {
      removed: [a.id],
      upserted: [
        {
          task_id: b.id,
          ready: true,
          blocked: false,
          open_blocker_count: 0,
          remaining_energy: { energy: 2, unweighted: 0 },
        },
        {
          task_id: c.id,
          ready: false,
          blocked: true,
          open_blocker_count: 1,
          remaining_energy: { energy: 4, unweighted: 0 },
        },
      ],
    },
    catalog: after.catalog,
  });
  const gap = delta({
    cursor: "must-not-appear",
    predecessor: "missing-cut",
    tasks: { upserted: [task("wrong")], removed: [] },
  });
  const requested = latch<void>();
  const corrected = openFeed();
  const original = setup(
    [
      feed(frame(before), frame(gap)),
      () => {
        requested.resolve();
        return corrected.respond();
      },
    ],
    {},
    bind,
  );
  const fresh = setup([openFeed(frame(after)).respond], {}, bind);
  try {
    await Promise.race([
      requested.promise,
      original.sync.done.then(() => {
        throw new Error("Gap did not request replay");
      }),
    ]);
    check(original.requests, [patchRequest(), patchRequest(oldCursor)]);
    check(
      original.observations.map((value) => value?.cursor),
      [oldCursor],
    );
    corrected.send(frame(patch));
    const applied = await snapshotAt(original.sync, newCursor);
    const bootstrapped = await snapshotAt(fresh.sync, newCursor);
    check(original.requests, [patchRequest(), patchRequest(oldCursor)]);
    check(
      original.observations.map((value) => value?.cursor),
      [oldCursor, newCursor],
    );
    check(original.observations.map(project), [
      {
        tasks: ["a:a", "b:b", "c:c"],
        dependencies: ['["b","a"]'],
        ready: [
          ["a", true],
          ["b", false],
          ["c", true],
        ],
        count: 3,
      },
      {
        tasks: ["b:B freed", "c:c"],
        dependencies: ['["c","b"]'],
        ready: [
          ["b", true],
          ["c", false],
        ],
        count: 2,
      },
    ]);
    check(applied, bootstrapped);
    check(applied.view_clock, { now, day: "2026-11-21", time_zone: "UTC" });
    check(applied.through, { generation: "initial", seq: 8 });
    check(applied.dependencies.get(dependencyKey(dependsOnB)), dependsOnB);
  } finally {
    original.sync.stop();
    fresh.sync.stop();
    await Promise.all([original.sync.done, fresh.sync.done]);
  }
};

function project(view: ProfileSnapshot | null) {
  if (!view) return null;
  return {
    tasks: [...view.tasks.values()].map((row) => `${row.id}:${row.title}`),
    dependencies: [...view.dependencies.keys()],
    ready: [...view.graph.values()].map((row) => [row.task_id, row.ready]),
    count: view.catalog.counts.all,
  };
}

export const advanceAndRollover: SyncCase = async (check, bind) => {
  const before = full();
  const writePosition = { generation: "initial", seq: 8 };
  const empty = delta({
    view_clock: { ...beforeClock, now: "2026-11-21T13:00:00Z" },
  });
  const after = full({ view_clock: nextClock, cursor: "new-day", seq: 8 });
  const rollover = delta({
    predecessor: newCursor,
    cursor: "new-day",
    view_clock: nextClock,
    through: writePosition,
    catalog: after.catalog,
  });
  const spans: SpanSample[] = [];
  const { sync, observations, requests } = setup(
    [openFeed(frame(before), frame(empty), frame(rollover)).respond],
    {},
    bind,
    (span) => spans.push(span),
  );
  try {
    const rolled = await snapshotAt(sync, "new-day");
    const [initial, advanced] = observations;
    if (!initial || !advanced)
      throw new Error("Missing initial or empty-Patch publication");
    check(
      observations.map((view) => [
        view?.cursor,
        view?.through.seq,
        view?.catalog.counts.today,
      ]),
      [
        [oldCursor, 7, 0],
        [newCursor, 8, 0],
        ["new-day", 8, 1],
      ],
    );
    check(advanced.through, writePosition);
    check(
      [
        advanced.tasks === initial.tasks,
        advanced.dependencies === initial.dependencies,
        advanced.graph === initial.graph,
        advanced.catalog === initial.catalog,
        advanced.view_clock === initial.view_clock,
      ],
      [true, true, true, true, true],
    );
    check(rolled.view_clock, {
      now: "2026-11-22T00:00:00Z",
      day: "2026-11-22",
      time_zone: "UTC",
    });
    check(rolled.catalog.views.today[1], {
      name: "Due today",
      task_ids: ["old"],
    });
    check(rolled.through, writePosition);
    check(
      [
        rolled.tasks === advanced.tasks,
        rolled.graph === advanced.graph,
        rolled.dependencies === advanced.dependencies,
      ],
      [true, true, true],
    );
    check(requests, [patchRequest()]);
    check(
      spans
        .filter(({ stage }) => stage.startsWith("sync_"))
        .map(({ stage, outcome }) => [stage, outcome]),
      [
        ["sync_bootstrap", "completed"],
        ["sync_patch", "completed"],
        ["sync_patch", "completed"],
      ],
    );
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const writeOnSubscribedScope: SyncCase = async (check, bind) => {
  const before = full();
  const live = openFeed(frame(before));
  const target = task("old");
  const edited = task("old", undefined, {
    title: "Saved",
    version: Version.make(2),
  });
  const through = { generation: "initial", seq: 8 };
  const payload = latch<unknown>();
  const { sync, requests } = setup(
    [
      live.respond,
      async (request) => {
        payload.resolve(await request.json());
        return refuse(200, { ...edited, operation_position: through })();
      },
    ],
    {},
    bind,
  );
  try {
    await snapshotAt(sync, oldCursor);
    const scope = sync.getScope();
    if (!scope) throw new Error("A synced Profile has no request scope");
    const reply = await scope.request((api, profile) =>
      api.tasks.edit({
        params: { profile, task: target.id },
        payload: { from_version: Version.make(1), changes: { title: "Saved" } },
      }),
    );
    check(await payload.promise, {
      from_version: 1,
      changes: { title: "Saved" },
    });
    check(reply.operation_position, { generation: "initial", seq: 8 });
    check(sync.getSnapshot()?.through, { generation: "initial", seq: 7 });
    const patch = delta({
      through,
      tasks: { removed: [], upserted: [edited] },
    });
    live.send(frame(patch));
    const applied = await snapshotAt(sync, newCursor);
    check(applied.through, reply.operation_position);
    check(applied.tasks.get(target.id)?.title, "Saved");
    check(sync.getScope() === scope, true);
    check(requests, [
      patchRequest(),
      ["PATCH", "/profiles/work/tasks/old", null, "Bearer surviving-session"],
    ]);
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const traceOpeningOnly: SyncCase = async (check, bind) => {
  const trace = {
    trace_id: DiagnosticTraceId.make("11111111-1111-4111-8111-111111111111"),
    request_id: DiagnosticRequestId.make(
      "22222222-2222-4222-8222-222222222222",
    ),
    action_id: DiagnosticActionId.make("33333333-3333-4333-8333-333333333333"),
  };
  const live = openFeed(frame(full()));
  const joins = latch<readonly (string | null)[]>();
  const spans: (readonly [string, RequestTrace | undefined])[] = [];
  const { sync, requests } = setup(
    [
      (request) => {
        joins.resolve([
          request.headers.get(traceHeaders.trace),
          request.headers.get(traceHeaders.request),
          request.headers.get(traceHeaders.action),
        ]);
        return live.respond();
      },
    ],
    { trace },
    bind,
    (span, join) => spans.push([span.stage, join]),
  );
  try {
    await snapshotAt(sync, oldCursor);
    check(await joins.promise, [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ]);
    live.send(frame(delta()));
    live.send(
      frame(
        delta({
          cursor: "second-remote",
          predecessor: newCursor,
          through: { generation: "initial", seq: 9 },
        }),
      ),
    );
    await snapshotAt(sync, "second-remote");
    check(requests, [patchRequest()]);
    check(
      spans.filter(([stage]) => stage === "decode"),
      [
        ["decode", trace],
        ["decode", undefined],
        ["decode", undefined],
      ],
    );
    check(
      spans.filter(([stage]) => stage.startsWith("sync_")),
      [
        ["sync_bootstrap", trace],
        ["sync_patch", undefined],
        ["sync_patch", undefined],
      ],
    );
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const rejectForeign: SyncCase = async (check, bind) => {
  const foreign = delta({ profile_id: home.id });
  const { sync, requests, observations } = setup(
    [feed(frame(full()), frame(foreign))],
    {},
    bind,
  );
  try {
    check(await failure(sync), "invalid_response");
    check(requests, [patchRequest()]);
    check(
      observations.map((view) => view?.cursor),
      [oldCursor],
    );
  } finally {
    sync.stop();
  }
};

export const rejectTombstone: SyncCase = async (check, bind) => {
  const message = delta();
  const tombstone = {
    ...message,
    tasks: { removed: [], upserted: [{ ...task("old"), deleted_at: now }] },
  };
  const wire = `event: patch\nid: ${newCursor}\ndata: ${JSON.stringify(tombstone)}\n\n`;
  const { sync, requests, observations } = setup(
    [feed(frame(full()), wire)],
    {},
    bind,
  );
  try {
    check(await failure(sync), "invalid_response");
    check(requests, [patchRequest()]);
    check(
      observations.map((view) => view?.cursor),
      [oldCursor],
    );
    check(
      [...(observations[0]?.tasks.values() ?? [])].map((row) => row.deleted_at),
      [null],
    );
  } finally {
    sync.stop();
  }
};
