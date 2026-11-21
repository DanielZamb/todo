import { it } from "@effect/vitest";
import { CONTRACT_ID, checkContractMajor } from "@todo/contract";
import { Effect } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { expect } from "vitest";
import { edited } from "./fixture/data.ts";
import { makeFixture, makeStreamFixture } from "./fixture/router.ts";
import {
  expectAuthAndErrors,
  expectHealth,
  expectPublishedDocument,
  expectSseOpening,
  expectTaskWire,
  generatedClientEdit,
} from "./wire-cases.ts";

const fixtureOrigin = "http://fixture.test";

it("encodes the carried Version preconditions and both live Task and History shapes", async () => {
  const fixture = makeFixture();
  try {
    await expectTaskWire(fixture.handler, fixtureOrigin);
    expect(
      await Effect.runPromise(
        generatedClientEdit(fixtureOrigin, fixture.handler),
      ),
    ).toEqual(edited);
  } finally {
    await fixture.dispose();
  }
});

it("encodes auth and authorized nullable Conflict envelopes and tags mapped and unmatched errors", async () => {
  const fixture = makeFixture();
  try {
    await expectAuthAndErrors(fixture.handler, fixtureOrigin);
  } finally {
    await fixture.dispose();
  }
});

it("allows a different fingerprint on the same major and names both majors on mismatch", async () => {
  const alternate = "f".repeat(64);
  expect(alternate).not.toBe(CONTRACT_ID);
  const fixture = makeFixture(alternate);
  try {
    await expectHealth(fixture.handler, fixtureOrigin, alternate);
    const incompatible = HttpEffect.toWebHandler(
      Effect.succeed(
        HttpServerResponse.text("future health format", {
          headers: { "X-Todo-Contract-Major": "2" },
        }),
      ),
    );
    const response = await incompatible(new Request(`${fixtureOrigin}/health`));
    const decodeHealth = Effect.gen(function* () {
      yield* checkContractMajor(
        Number(response.headers.get("X-Todo-Contract-Major")),
      );
      return yield* Effect.tryPromise({
        try: () => response.json(),
        catch: () => new Error("Future health body was decoded"),
      });
    });
    expect(await Effect.runPromise(Effect.flip(decodeHealth))).toMatchObject({
      _tag: "ContractMajorMismatch",
      message:
        "Todo contract major mismatch: client expects 1, server reports 2",
      received: 2,
    });
    expect(response.bodyUsed).toBe(false);
  } finally {
    await fixture.dispose();
  }
});

it("includes the major on the SSE opening response and encodes c15 frames", async () => {
  const fixture = makeStreamFixture();
  try {
    await expectSseOpening(fixture.handler, fixtureOrigin);
  } finally {
    await fixture.dispose();
  }
});

const port = process.env.TODO_CONTRACT_FIXTURE_PORT;
const streamPort = process.env.TODO_CONTRACT_FIXTURE_STREAM_PORT;
it.skipIf(!port || !streamPort)(
  "uses the independently compiled fixture over HTTP loopback",
  async () => {
    const origin = `http://127.0.0.1:${port}`;
    await expectHealth(fetch, origin);
    await expectPublishedDocument(fetch, origin);
    await expectTaskWire(fetch, origin);
    await expectAuthAndErrors(fetch, origin);
    expect(await Effect.runPromise(generatedClientEdit(origin, fetch))).toEqual(
      edited,
    );
    await expectSseOpening(fetch, `http://127.0.0.1:${streamPort}`);
  },
);
