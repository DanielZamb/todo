import { expect, it } from "@effect/vitest";
import { ClientFailure } from "../src/failures.ts";
import { nextQueryTurn, queryCheckpoint } from "../src/query/checkpoint.ts";

it("schedules nextQueryTurn on the microtask queue before any macrotask timer fires", async () => {
  const order: string[] = [];
  const signal = new AbortController().signal;
  const macro = new Promise<void>((resolve) =>
    setTimeout(() => {
      order.push("macrotask");
      resolve();
    }, 0),
  );
  const turn = nextQueryTurn(signal).then(() => {
    order.push("turn");
  });
  order.push("sync");
  await Promise.all([turn, macro]);
  expect(order).toEqual(["sync", "turn", "macrotask"]);
});

it("rejects nextQueryTurn with cancelled when already aborted or aborted before the microtask runs", async () => {
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  const immediate = await nextQueryTurn(alreadyAborted.signal).catch(
    (error: unknown) => error,
  );
  expect(immediate).toBeInstanceOf(ClientFailure);
  expect((immediate as ClientFailure).code).toBe("cancelled");

  const controller = new AbortController();
  const pending = nextQueryTurn(controller.signal).catch(
    (error: unknown) => error,
  );
  controller.abort();
  const cancelled = await pending;
  expect(cancelled).toBeInstanceOf(ClientFailure);
  expect((cancelled as ClientFailure).code).toBe("cancelled");
});

it("returns undefined within a 5 ms slice, yields via macrotask once elapsed, and rejects on abort", async () => {
  const controller = new AbortController();
  const checkpoint = queryCheckpoint(controller.signal);
  expect(checkpoint()).toBeUndefined();

  const start = performance.now();
  while (performance.now() - start < 7) {
    // Burn past the 5 ms checkpoint slice so the next call yields.
  }

  const order: string[] = [];
  const macro = new Promise<void>((resolve) =>
    setTimeout(() => {
      order.push("macrotask");
      resolve();
    }, 0),
  );
  const wait = checkpoint();
  expect(wait).toBeInstanceOf(Promise);
  await Promise.all([
    macro,
    wait?.then(() => {
      order.push("checkpoint");
    }),
  ]);
  expect(order).toEqual(["macrotask", "checkpoint"]);

  // A fresh aborted yield rejects cleanly as cancelled, and synchronous calls throw cancelled.
  const abortController = new AbortController();
  const abortCheckpoint = queryCheckpoint(abortController.signal);
  const sliceStart = performance.now();
  while (performance.now() - sliceStart < 7) {
    // Exhaust slice.
  }
  const abortWait = abortCheckpoint()?.catch((error: unknown) => error);
  abortController.abort();
  const abortedResult = await abortWait;
  expect(abortedResult).toBeInstanceOf(ClientFailure);
  expect((abortedResult as ClientFailure).code).toBe("cancelled");

  expect(() => abortCheckpoint()).toThrow(ClientFailure);
});
