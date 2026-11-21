import type { ProfileSync, TaskQuery } from "../src/index.ts";
import { createPreparedFields } from "../src/query/prepared-fields.ts";
import { matching } from "./query-pipeline-cases.ts";
import {
  type Check,
  delta,
  frame,
  full,
  home,
  newCursor,
  openFeed,
  setup,
  snapshotAt,
  task,
  work,
} from "./sync-fixture.ts";

export async function preparedFields(check: Check) {
  const store = createPreparedFields({
    fields: 2,
    sourceUnits: 6,
    preparedUnits: 11,
  });
  const signal = new AbortController().signal;
  const before = task("id", work.id, { title: "Straße", description: "Café" });
  const oversized = task("other", work.id, {
    title: "strasse",
    description: "ﷺ",
  });
  await store.prepare([before, oversized], signal);
  check(store.get(before, "title")?.words, [
    { text: "strasse", start: 0, end: 6 },
  ]);
  const description = store.get(before, "description");
  check(description?.words, [{ text: "cafe", start: 0, end: 4 }]);
  check(
    [store.get(oversized, "title"), store.get(oversized, "description")],
    [undefined, undefined],
  );
  const edited = { ...before, title: "ﬁx" };
  await store.prepare([edited], signal);
  check(
    [
      store.get(edited, "title")?.words,
      store.get(edited, "description") === description,
    ],
    [[{ text: "fix", start: 0, end: 2 }], true],
  );
  check(store.get(before, "title"), undefined);
  store.discard([before.id]);
  check(
    [store.get(edited, "title"), store.get(edited, "description")],
    [undefined, undefined],
  );
  await store.prepare([oversized], signal);
  check(
    [store.get(oversized, "title"), store.get(oversized, "description")],
    [undefined, undefined],
  );
  const punctuation = [
    task("1", work.id, { title: "-" }),
    task("2", work.id, { title: "-" }),
    task("3", work.id, { title: "-" }),
  ];
  await store.prepare(punctuation, signal);
  check(
    punctuation.map((row) => store.get(row, "title")?.preparedUnits),
    [1, 1, undefined],
  );
  store.clear();
  check(
    punctuation.map((row) => store.get(row, "title")),
    [undefined, undefined, undefined],
  );
}

const query = {
  view: { kind: "list" },
  input: { kind: "mixed", source: "strasse p1" },
} satisfies TaskQuery;

export async function patchFields(check: Check) {
  const prior = task("a", work.id, { title: "🧭 Straße", priority: "P1" });
  const removed = task("b", work.id, { title: "🧭 Straße", priority: "P1" });
  const cut = full({ tasks: [prior, removed] });
  const stream = openFeed(frame(cut));
  const preparation: string[] = [];
  const { sync } = setup(
    [stream.respond],
    {},
    undefined,
    ({ stage, outcome }) => {
      if (stage === "search_preparation") preparation.push(outcome);
    },
  );
  try {
    await snapshotAt(sync, cut.cursor);
    check(
      matching(await sync.queryTasks(query)),
      ["a", "b"].map((id) => [id, [{ field: "title", start: 3, end: 9 }]]),
    );
    const edited = task("a", work.id, { title: "Straße", priority: "P1" });
    const patch = delta({
      tasks: { upserted: [edited], removed: [removed.id] },
    });
    stream.send(frame(patch));
    await snapshotAt(sync, newCursor);
    check(matching(await sync.queryTasks(query)), [
      ["a", [{ field: "title", start: 0, end: 6 }]],
    ]);
    check(preparation, ["completed", "completed"]);
  } finally {
    sync.stop();
    await sync.done;
  }
}

export async function scopeChange(check: Check) {
  const before = full({
    tasks: [task("same-id", work.id, { title: "🧭 Straße", priority: "P1" })],
  });
  const after = full({
    profile: home,
    cursor: "replacement",
    generation: "restore-1",
    tasks: [task("same-id", home.id, { title: "Straße", priority: "P1" })],
  });
  const first = openFeed(frame(before));
  const second = openFeed(frame(after));
  let switchProfile = () => {};
  const { sync, client } = setup(
    [first.respond, second.respond],
    {},
    undefined,
    ({ stage }) => {
      if (stage === "search_evaluation") switchProfile();
    },
  );
  let replacement: ProfileSync | undefined;
  const published: unknown[] = [];
  try {
    await snapshotAt(sync, before.cursor);
    switchProfile = () => {
      switchProfile = () => {};
      replacement = client.syncProfile({
        profile: home.id,
        credential: "surviving-session",
      });
    };
    const late = await sync
      .queryTasks(query, {
        publish: (value) => published.push(matching(value)),
      })
      .catch((error: unknown) =>
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : error,
      );
    check([late, published, sync.getSnapshot()], ["stale_scope", [], null]);
    if (!replacement)
      throw new Error("The active query did not switch Profile");
    await snapshotAt(replacement, after.cursor);
    check(matching(await replacement.queryTasks(query)), [
      ["same-id", [{ field: "title", start: 0, end: 6 }]],
    ]);
  } finally {
    sync.stop();
    replacement?.stop();
    await sync.done;
    await replacement?.done;
  }
}

export async function superseded(check: Check) {
  const cut = full({
    tasks: [task("a", work.id, { title: "Straße", priority: "P1" })],
  });
  const stream = openFeed(frame(cut));
  const seen: string[] = [];
  const { sync } = setup([stream.respond], {}, undefined, ({ stage }) => {
    if (stage === "search_evaluation" || stage === "domain") seen.push(stage);
  });
  try {
    await snapshotAt(sync, cut.cursor);
    const previous = sync
      .queryTasks(query, { publish: () => seen.push("old publish") })
      .catch((error: unknown) =>
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : error,
      );
    const latest = sync.queryTasks(query, {
      publish: () => seen.push("new publish"),
    });
    check(seen, []);
    check(await previous, "cancelled");
    check(matching(await latest), [
      ["a", [{ field: "title", start: 0, end: 6 }]],
    ]);
    check(seen, ["domain", "search_evaluation", "new publish"]);
  } finally {
    sync.stop();
    await sync.done;
  }
}
