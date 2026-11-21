import { TaskId } from "@todo/domain";
import { latch } from "./latch.ts";
import {
  failure,
  feed,
  frame,
  full,
  home,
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
} from "./sync-fixture.ts";

export const deletedProfile: SyncCase = async (check, bind) => {
  const replacement = full({
    profile: home,
    tasks: [task("remaining", home.id)],
    cursor: newCursor,
  });
  const before = openFeed(frame(full()));
  const selected: string[] = [];
  let drops = 0;
  const { sync, requests, observations } = setup(
    [before.respond, notFound, openFeed(frame(replacement)).respond],
    {
      selectProfile: async ({ previousProfile, signal }) => {
        selected.push(previousProfile);
        check(signal.aborted, false);
        return home.id;
      },
      onCredentialRejected: () => drops++,
    },
    bind,
  );
  try {
    await snapshotAt(sync, oldCursor);
    const stale = sync.getScope();
    if (!stale) throw new Error("Missing initial scope");
    before.send(reset("scope_changed"));
    const remaining = await snapshotAt(sync, newCursor);
    check(requests, [
      patchRequest(),
      patchRequest(),
      patchRequest(null, "home"),
    ]);
    check(selected, ["work"]);
    check(drops, 0);
    check(
      observations.map(
        (view) => view && [view.profile_id, [...view.tasks.keys()]],
      ),
      [["work", ["old"]], null, ["home", ["remaining"]]],
    );
    check([remaining.profile_id, sync.getScope()?.profile], ["home", "home"]);
    check(
      stale.commit(() => {
        throw new Error("Old result published");
      }),
      false,
    );
  } finally {
    sync.stop();
    await sync.done;
  }
};

export const singleDeletionProbe: SyncCase = async (check, bind) => {
  for (const [probe, selectFormer, expected] of [
    [feed(), false, "invalid_response"],
    [refuse(404, { message: "Unknown 404" }), false, "invalid_response"],
    [notFound, true, 404],
  ] as const) {
    const selected: string[] = [];
    const { sync, requests, observations } = setup(
      [feed(frame(full()), reset("scope_changed")), probe],
      {
        selectProfile: async ({ previousProfile }) => {
          selected.push(previousProfile);
          return previousProfile;
        },
      },
      bind,
    );
    try {
      check(await failure(sync), expected);
      check(requests, [patchRequest(), patchRequest()]);
      check(selected, selectFormer ? ["work"] : []);
      check(
        observations.map((view) => view?.cursor ?? null),
        [oldCursor, null],
      );
    } finally {
      sync.stop();
    }
  }
};

export const cancelLateSelection: SyncCase = async (check, bind) => {
  const waiting = latch<AbortSignal>();
  const choose = latch<typeof home.id>();
  const successor = openFeed(frame(full({ cursor: newCursor })));
  const { sync, client, requests, observations } = setup(
    [feed(frame(full()), reset("scope_changed")), notFound, successor.respond],
    {
      selectProfile: ({ signal }) => {
        waiting.resolve(signal);
        return choose.promise;
      },
    },
    bind,
  );
  try {
    const signal = await Promise.race([
      waiting.promise,
      sync.done.then(() => {
        throw new Error("Selection never started");
      }),
    ]);
    const active = client.syncProfile({
      profile: task("old").profile_id,
      credential: "new-session",
    });
    try {
      const cancelled = await Promise.race([
        sync.done.then(() => "stopped"),
        new Promise((resolve) => setTimeout(() => resolve("waiting"), 0)),
      ]);
      check(cancelled, "stopped");
      check(signal.aborted, true);
      sync.stop();
      choose.resolve(home.id);
      await snapshotAt(active, newCursor);
      check(
        active.getScope()?.commit(() => {}),
        true,
      );
      check(
        observations.map((view) => view?.cursor ?? null),
        [oldCursor, null],
      );
      check(requests, [
        patchRequest(),
        patchRequest(),
        ["GET", "/profiles/work/patches", null, "Bearer new-session"],
      ]);
      client.signOut();
      check(active.getSnapshot(), null);
      await active.done;
    } finally {
      active.stop();
      await active.done;
    }
  } finally {
    choose.resolve(home.id);
    sync.stop();
    await sync.done;
  }
};

export const fenceLateRead: SyncCase = async (check, bind) => {
  const started = latch<void>();
  const late = latch<Response>();
  const before = openFeed(frame(full()));
  const next = openFeed(
    frame(full({ cursor: newCursor, tasks: [task("new")] })),
  );
  const { sync, requests } = setup(
    [
      before.respond,
      () => {
        started.resolve();
        return late.promise;
      },
      next.respond,
    ],
    {},
    bind,
  );
  try {
    await snapshotAt(sync, oldCursor);
    const old = sync.getScope();
    if (!old) throw new Error("Missing initial scope");
    const result = old
      .request((api, profile) =>
        api.tasks.show({ params: { profile, task: TaskId.make("old") } }),
      )
      .then(
        () => "published",
        (error: unknown) =>
          error instanceof Error && "code" in error ? error.code : error,
      );
    await started.promise;
    before.send(reset("generation_changed"));
    await snapshotAt(sync, newCursor);
    late.resolve(refuse(200, task("old"))());
    check(await result, "stale_scope");
    check(
      old.commit(() => {}),
      false,
    );
    check(
      sync.getScope()?.commit(() => {}),
      true,
    );
    check([...(sync.getSnapshot()?.tasks.keys() ?? [])], ["new"]);
    check(requests, [
      patchRequest(),
      ["GET", "/profiles/work/tasks/old", null, "Bearer surviving-session"],
      patchRequest(),
    ]);
  } finally {
    late.resolve(refuse(200, task("old"))());
    sync.stop();
    await sync.done;
  }
};
