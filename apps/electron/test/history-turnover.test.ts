import assert from "node:assert/strict";
import { it } from "@effect/vitest";
import { target } from "../../../packages/client-core/test/intent-fixture.ts";
import { task, work } from "../../../packages/client-core/test/sync-fixture.ts";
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
        if (delay && request.path.endsWith("/draft/history")) {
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
