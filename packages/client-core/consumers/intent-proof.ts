import assert from "node:assert/strict";
import { join } from "node:path";
import { ProfileId, Version } from "@todo/domain";
import { DiagnosticActionId, DiagnosticTraceId } from "@todo/profiler";
import type { ProfileSnapshot, ProfileSync } from "../src/index.ts";
import { local } from "./real-provisioning.ts";
import { stockProcess } from "./stock-process.ts";

const [mode, binary] = process.argv.slice(2);
assert.ok(mode === "stock" && binary && process.env.HOME);
const database = join(process.env.HOME, "m36-intents.db");
const server = stockProcess(binary, database);
let release = () => {};
const heldResponse = new Promise<void>((resolve) => {
  release = resolve;
});
let edits = 0;
let subscriptions = 0;
const trace = {
  trace_id: DiagnosticTraceId.make("11111111-1111-4111-8111-111111111111"),
  action_id: DiagnosticActionId.make("22222222-2222-4222-8222-222222222222"),
};

try {
  const host = local(database, {
    async http(request) {
      const path = new URL(request.url).pathname;
      if (path === "/profiles/work/patches") {
        subscriptions++;
        assert.ok(request.headers.get("authorization")?.startsWith("Bearer "));
      }
      if (
        request.method !== "PATCH" ||
        !path.startsWith("/profiles/work/tasks/")
      )
        return fetch(request);
      const edit = ++edits;
      const response = await fetch(request);
      if (edit === 1) {
        assert.equal(request.headers.get("x-todo-trace"), trace.trace_id);
        await heldResponse;
      }
      if (edit === 3) {
        assert.equal(response.status, 200);
        await response.body?.cancel();
        throw new Error("Deliberately dropped the successful edit response");
      }
      return response;
    },
  });
  const { client, endpoint } = await host.connect({
    start: async () => server,
  });
  assert.equal(endpoint.build, "2da2f24c9bcd6c721425f10045f0eb792aabd4ed");
  assert.ok(
    endpoint.port > 0 && endpoint.port !== 4310 && endpoint.port !== 14310,
  );
  const passphrase = "scratch-m36-intents";
  await host.initialize({ profile: "work", passphrase });
  const session = await client
    .setScope({ credential: null, profile: null })
    .request((api) => api.signIn.signIn({ payload: { passphrase } }));
  const denied = await fetch(
    `http://127.0.0.1:${endpoint.port}/profiles/work/patches`,
  );
  assert.equal(denied.status, 401);
  await denied.body?.cancel();

  const sync = client.syncProfile({
    profile: ProfileId.make("work"),
    credential: session.credential,
  });
  try {
    assert.equal((await readCut(sync, () => true)).tasks.size, 0);
    const scope = sync.getScope();
    assert.ok(scope);
    const { id: task } = await scope.request((api, profile) =>
      api.tasks.create({
        params: { profile },
        payload: { title: "Draft for review" },
      }),
    );
    const original = await readCut(sync, (view) => view.tasks.has(task));
    const draft = original.tasks.get(task);
    assert.ok(draft);
    const success = scope.submitIntent(
      (api, profile) =>
        api.tasks.edit({
          params: { profile, task },
          payload: {
            from_version: draft.version,
            changes: { title: "Reviewed" },
          },
        }),
      { task, trace },
    );
    assert.deepEqual(sync.getPendingIntents(), [{ id: success.id, task }]);
    assert.equal(sync.getSnapshot(), original);
    const committed = await readCut(
      sync,
      (view) => view.tasks.get(task)?.version === 2,
    );
    assert.equal(committed.tasks.get(task)?.title, "Reviewed");
    assert.deepEqual(sync.getPendingIntents(), [{ id: success.id, task }]);
    release();
    const accepted = await success.result;
    assert.deepEqual(accepted, {
      kind: "settled",
      operation_position: committed.through,
      trace,
    });
    assert.deepEqual(sync.getPendingIntents(), []);

    const attempt = (from_version: Version, title: string) =>
      scope.submitIntent(
        (api, profile) =>
          api.tasks.edit({
            params: { profile, task },
            payload: { from_version, changes: { title } },
          }),
        { task },
      );
    const deniedEdit = await attempt(draft.version, "Stale edit").result;
    assert.equal(deniedEdit.kind, "refused");
    assert.deepEqual(
      [
        deniedEdit.refusal.status,
        deniedEdit.current?.version,
        deniedEdit.current?.title,
      ],
      [409, 2, "Reviewed"],
    );
    assert.match(deniedEdit.reason, /Version is stale/);
    assert.equal(sync.getSnapshot(), committed);
    assert.equal(edits, 2);

    const lost = await attempt(Version.make(2), "Saved despite lost reply")
      .result;
    assert.equal(lost.kind, "unknown");
    assert.deepEqual(
      [lost.code, lost.recovery],
      ["write_outcome_unknown", { kind: "history", task }],
    );
    const recoveryTask = lost.recovery.task;
    assert.ok(recoveryTask);
    const history = await scope.request((api, profile) =>
      api.reads.history({ params: { profile, task: recoveryTask } }),
    );
    assert.equal(
      history.filter((entry) => entry.outcome === "rejected").length,
      1,
    );
    const recovered = history.find(
      (entry) => entry.outcome === "committed" && entry.to_version === 3,
    );
    assert.ok(recovered);
    assert.equal(recovered.event.kind, "TaskEdited");
    const latest = await readCut(
      sync,
      (view) => view.tasks.get(task)?.version === 3,
    );
    assert.equal(latest.tasks.get(task)?.title, "Saved despite lost reply");
    assert.deepEqual(sync.getPendingIntents(), []);
    assert.equal(edits, 3);
    assert.equal(subscriptions, 1);
    console.log(
      JSON.stringify({
        build: endpoint.build,
        port: endpoint.port,
        requestedPort: 0,
        unauthorized: denied.status,
        subscriptions,
        edits,
        settled: committed.through,
        conflict: deniedEdit.refusal.status,
        currentVersion: deniedEdit.current?.version,
        lost: lost.code,
        recoveredVersion: recovered.to_version,
        through: latest.through,
      }),
    );
  } finally {
    release();
    sync.stop();
    await sync.done;
  }
} finally {
  await server.stop();
}

function readCut(
  sync: ProfileSync,
  accepts: (view: ProfileSnapshot) => boolean,
) {
  let unsubscribe = () => {};
  const match = new Promise<ProfileSnapshot>((resolve) => {
    function inspect() {
      const view = sync.getSnapshot();
      if (view && accepts(view)) resolve(view);
    }
    unsubscribe = sync.subscribe(inspect);
    inspect();
  });
  return Promise.race([
    match,
    sync.done.then(() => {
      throw new Error("The Profile stopped before the committed view arrived");
    }),
  ]).finally(unsubscribe);
}
