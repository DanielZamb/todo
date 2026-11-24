import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  editDraft,
  reply,
  target,
} from "../../../packages/client-core/test/intent-fixture.ts";
import {
  delta,
  frame,
  full,
  home,
  refuse,
  task,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { createDesktopSession } from "../src/session/session.ts";
import { editTask } from "../src/tasks/commands.ts";
import { at, setup, signedIn, source } from "./auth-session-cases.ts";

export async function taskIntentOrder(mode: "response-first" | "patch-first") {
  const fixture = setup();
  const model = createDesktopSession(fixture.bridge);
  try {
    await signedIn(model);
    model.choose(work.id, source);
    const before = await at(model, "A-work");
    const base = before.snapshot.tasks.get(target);
    assert.ok(base);
    const intent = model.submitTaskIntent(
      work.id,
      editTask(
        base,
        {
          title: "Attempted desktop title",
          description: null,
          priority: base.priority,
          energy: base.energy,
        },
        base.version,
      ),
      { task: target },
    );
    assert.ok(intent);
    assert.deepEqual(
      model.getView().kind === "profile" && (await at(model, "A-work")).pending,
      [{ id: 1, task: "draft" }],
    );
    assert.deepEqual(await fixture.payload, {
      from_version: 1,
      changes: { title: "Attempted desktop title" },
    });
    const updated = task(target, work.id, {
      title: "Authoritative Patch title",
    });
    const projected = full({
      tasks: [updated],
      cursor: "patched",
      generation: "G",
      seq: 12,
    });
    const feed = fixture.feeds[0];
    assert.ok(feed);
    function apply() {
      feed?.send(
        frame(
          delta({
            predecessor: "A-work",
            cursor: "patched",
            through: { generation: "G", seq: 12 },
            tasks: { upserted: [{ ...updated, version: 2 }], removed: [] },
            catalog: projected.catalog,
          }),
        ),
      );
    }
    if (mode === "response-first") {
      fixture.release(reply(12));
      await fixture.replyRead;
      await delay(10);
      const held = await at(model, "A-work");
      assert.equal(held.snapshot.tasks.get(target)?.title, "A work Task");
      assert.deepEqual(held.pending, [{ id: 1, task: "draft" }]);
      apply();
    } else {
      apply();
      const held = await at(model, "patched");
      assert.equal(
        held.snapshot.tasks.get(target)?.title,
        "Authoritative Patch title",
      );
      assert.deepEqual(held.pending, [{ id: 1, task: "draft" }]);
      fixture.release(reply(12));
    }
    assert.deepEqual(await intent.result, {
      kind: "settled",
      operation_position: { generation: "G", seq: 12 },
    });
    const cut = await at(model, "patched");
    assert.deepEqual(cut.pending, []);
    const query = await model.queryTasks(cut.snapshot, {
      view: { kind: "catalog", name: "all" },
    });
    assert.deepEqual(
      query?.kind === "catalog" &&
        query.tasks.map(({ id, title, version }) => [id, title, version]),
      [["draft", "Authoritative Patch title", 2]],
    );
  } finally {
    fixture.release(reply(12));
    model.close();
  }
}

export async function taskIntentRefusal(mode: "conflict" | "lost" | "invalid") {
  const fixture = setup();
  const model = createDesktopSession(fixture.bridge);
  try {
    await signedIn(model);
    model.choose(work.id, source);
    const before = await at(model, "A-work");
    const base = before.snapshot.tasks.get(target);
    assert.ok(base);
    const intent = model.submitTaskIntent(
      work.id,
      editTask(
        base,
        {
          title: "Kept draft",
          description: null,
          priority: base.priority,
          energy: base.energy,
        },
        base.version,
      ),
      { task: target },
    );
    assert.ok(intent);
    await fixture.payload;
    switch (mode) {
      case "conflict":
        fixture.release(
          refuse(409, {
            _tag: "Conflict",
            latest: {
              ...base,
              version: 2,
              title: "Current server title",
              description: "Current server description",
            },
            exit_code: 4,
            exit_meaning: "Conflict",
          })(),
        );
        break;
      case "lost":
        fixture.interrupt(new Error("Reply lost after dispatch"));
        break;
      case "invalid":
        fixture.release(
          refuse(422, {
            _tag: "InvalidTask",
            exit_code: 2,
            exit_meaning: "validation or usage",
            message: "Title is required",
          })(),
        );
        break;
    }
    const outcome = await intent.result;
    assert.equal(
      (await at(model, "A-work")).snapshot.tasks.get(target)?.title,
      "A work Task",
    );
    if (mode === "lost") {
      assert.deepEqual(outcome, {
        kind: "unknown",
        code: "write_outcome_unknown",
        reason:
          "The server may have applied this command. Inspect History before retrying.",
        recovery: { kind: "history", task: "draft" },
      });
      await model.openHistory();
      assert.deepEqual((await at(model, "A-work")).history, {
        kind: "loaded",
        task: target,
        entries: [],
      });
      assert.deepEqual(fixture.requests.slice(-2), [
        "A PATCH /profiles/work/tasks/draft",
        "A GET /profiles/work/tasks/draft/history/with-actors",
      ]);
    } else {
      assert.equal(outcome.kind, "refused");
      assert.deepEqual(
        [
          outcome.current?.title,
          outcome.current?.description,
          outcome.current?.version,
          outcome.refusal.status,
        ],
        mode === "conflict"
          ? ["Current server title", "Current server description", 2, 409]
          : [undefined, undefined, undefined, 422],
      );
      assert.deepEqual(fixture.requests.slice(-1), [
        "A PATCH /profiles/work/tasks/draft",
      ]);
    }
  } finally {
    model.close();
  }
}

export async function taskIntentScope() {
  const fixture = setup();
  const model = createDesktopSession(fixture.bridge);
  try {
    await signedIn(model);
    model.choose(work.id, source);
    const workCut = await at(model, "A-work");
    assert.equal(
      model.submitTaskIntent(home.id, editDraft, { task: target }),
      undefined,
      "A handler with the wrong Profile cannot submit",
    );
    const feed = fixture.feeds[0];
    assert.ok(feed);
    feed.send(
      frame(
        delta({
          predecessor: "A-work",
          cursor: "deleted",
          through: { generation: "G", seq: 12 },
          tasks: { upserted: [], removed: [target] },
          graph: { upserted: [], removed: [target] },
          catalog: full({ tasks: [] }).catalog,
        }),
      ),
    );
    const deleted = await at(model, "deleted");
    assert.equal(deleted.snapshot.tasks.has(target), false);
    assert.equal(
      model.submitTaskIntent(work.id, editDraft, { task: target }),
      undefined,
      "A disappeared Task cannot be submitted by a stale editor",
    );
    assert.deepEqual(deleted.pending, []);
    model.choose(home.id, source);
    assert.equal(
      model.queryTasks(workCut.snapshot, {
        view: { kind: "catalog", name: "all" },
      }),
      undefined,
    );
    const after = await at(model, "A-home");
    assert.equal(after.snapshot.tasks.get(target)?.title, "A home Task");
    assert.deepEqual(fixture.requests, [
      "A GET /profiles",
      "A GET /profiles/work/patches",
      "A GET /profiles/home/patches",
    ]);
  } finally {
    fixture.release(reply(12));
    model.close();
  }
}
