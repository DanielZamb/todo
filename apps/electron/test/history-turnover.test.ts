import assert from "node:assert/strict";
import { it } from "@effect/vitest";
import { target } from "../../../packages/client-core/test/intent-fixture.ts";
import { task, work } from "../../../packages/client-core/test/sync-fixture.ts";
import {
  actedHistory,
  history,
} from "../../../packages/contract/test/fixture/data.ts";
import { createDesktopSession } from "../src/session/session.ts";
import { at, setup, signedIn, source } from "./auth-session-cases.ts";

it("clears a retired Task's History and fences its delayed reply", async () => {
  const fixture = setup();
  const other = task("other", work.id).id;
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let delay = false;
  const http = fixture.bridge.http;
  const model = createDesktopSession({
    ...fixture.bridge,
    http: {
      ...http,
      async open(request) {
        const response = await http.open(request);
        if (delay && request.path.endsWith("/draft/history/with-actors")) {
          held.resolve();
          await release.promise;
        }
        return response;
      },
    },
  });
  try {
    await signedIn(model);
    model.choose(work.id, source);
    await at(model, "A-work");
    await model.openHistory(target);
    assert.deepEqual((await at(model, "A-work")).history, {
      kind: "loaded",
      task: "draft",
      entries: [],
    });
    model.clearHistory(target);
    assert.equal((await at(model, "A-work")).history, undefined);

    delay = true;
    const late = model.openHistory(target);
    await held.promise;
    model.clearHistory(target);
    await model.openHistory(other);
    model.clearHistory(target);
    release.resolve();
    await late;
    assert.deepEqual((await at(model, "A-work")).history, {
      kind: "loaded",
      task: "other",
      entries: [],
    });
  } finally {
    release.resolve();
    model.close();
  }
});

it("reads /history/with-actors, decodes ActedOpLogEntry rows, and rejects plain entries without actor_kind", async () => {
  const fixture = setup();
  const model = createDesktopSession(fixture.bridge);
  try {
    await signedIn(model);
    model.choose(work.id, source);
    await at(model, "A-work");

    fixture.setHistory(() =>
      Response.json(actedHistory, {
        headers: { "X-Todo-Contract-Major": "1" },
      }),
    );
    await model.openHistory(target);
    assert.equal(
      fixture.requests.at(-1),
      "A GET /profiles/work/tasks/draft/history/with-actors",
    );
    assert.deepEqual((await at(model, "A-work")).history, {
      kind: "loaded",
      task: "draft",
      entries: actedHistory,
    });

    fixture.setHistory(() =>
      Response.json(history, {
        headers: { "X-Todo-Contract-Major": "1" },
      }),
    );
    await model.openHistory(target);
    assert.deepEqual((await at(model, "A-work")).history, {
      kind: "failed",
      task: "draft",
    });
  } finally {
    model.close();
  }
});
