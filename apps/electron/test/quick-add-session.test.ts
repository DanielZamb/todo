import assert from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { ClientFailure, HttpRefusal } from "@todo/client-core";
import {
  home,
  refuse,
  work,
} from "../../../packages/client-core/test/sync-fixture.ts";
import { createDesktopSession } from "../src/session/session.ts";
import { quickAddInput } from "../src/tasks/quick-add-state.ts";
import { at, setup, signedIn, source } from "./auth-session-cases.ts";

it("parses quick add tokens in the active Profile, forwards refusals, and fences stale scopes", async () => {
  const fixture = setup();
  const model = createDesktopSession(fixture.bridge);
  try {
    const payload = quickAddInput(
      "Pay rent p2 #finance @Home due:2026-12-01",
      "2026-11-24T00:00:00Z",
      "UTC",
    );
    assert.ok(payload);
    expect(model.parseQuickAdd(work.id, payload)).toBeUndefined();

    await signedIn(model);
    expect(model.parseQuickAdd(work.id, payload)).toBeUndefined();

    model.choose(work.id, source);
    await at(model, "A-work");

    expect(model.parseQuickAdd(home.id, payload)).toBeUndefined();

    const seenBodies: unknown[] = [];
    fixture.setQuickAdd(async (_url, init) => {
      seenBodies.push(await new Response(init.body).json());
      return Response.json(
        {
          title: "Pay rent",
          priority: "P2",
          tags: ["finance"],
          project: "Home",
          due_at: { kind: "date", date: "2026-12-01" },
          scheduled_at: null,
        },
        { headers: { "X-Todo-Contract-Major": "1" } },
      );
    });

    const parsed = await model.parseQuickAdd(work.id, payload);
    expect(seenBodies).toEqual([payload]);
    expect(parsed).toMatchObject({
      title: "Pay rent",
      priority: "P2",
      tags: ["finance"],
      project: "Home",
    });

    fixture.setQuickAdd(async () =>
      refuse(422, {
        _tag: "InvalidTask",
        message: "Add a title.",
        exit_code: 2,
        exit_meaning: "validation or usage",
      })(),
    );
    await expect(model.parseQuickAdd(work.id, payload)).rejects.toBeInstanceOf(
      HttpRefusal,
    );

    const pendingResponse = Promise.withResolvers<Response>();
    fixture.setQuickAdd(() => pendingResponse.promise);
    const inFlight = model.parseQuickAdd(work.id, payload);
    assert.ok(inFlight);
    const inFlightOutcome = inFlight.then(
      (draft) => ({ kind: "ok" as const, draft }),
      (error: unknown) => ({ kind: "error" as const, error }),
    );

    model.choose(home.id, source);
    await at(model, "A-home");
    pendingResponse.resolve(
      Response.json(
        {
          title: "Stale",
          priority: "P3",
          tags: [],
          project: null,
          due_at: null,
          scheduled_at: null,
        },
        { headers: { "X-Todo-Contract-Major": "1" } },
      ),
    );
    const outcome = await inFlightOutcome;
    assert.equal(outcome.kind, "error");
    assert.ok(outcome.error instanceof ClientFailure);
    assert.equal(outcome.error.code, "stale_scope");
  } finally {
    model.close();
  }
});
