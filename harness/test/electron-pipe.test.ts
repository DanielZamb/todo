import { PassThrough } from "node:stream";
import { expect, it } from "@effect/vitest";
import { withCleanup } from "../src/cleanup-error.mjs";
import { chromiumPipe } from "../src/index.ts";

it("aborts an unanswered pipe command and discards a late reply", async () => {
  const read = new PassThrough();
  const write = new PassThrough();
  const pipe = chromiumPipe({ read, write });
  const run = async () => {
    const abort = new AbortController();
    const pending = pipe.send(
      "Accessibility.getFullAXTree",
      {},
      abort.signal,
      "owner",
    );
    abort.abort(new Error("aborted fixture command"));
    const outcome = await Promise.race([
      pending.catch((error) => error.message),
      Bun.sleep(100).then(() => "left waiting"),
    ]);
    expect(outcome).toBe("aborted fixture command");
    read.write('{"id":1,"result":{"value":"old"}}\0');
    const next = pipe.send(
      "Accessibility.getFullAXTree",
      {},
      new AbortController().signal,
      "owner",
    );
    read.write('{"id":2,"result":{"value":"new"}}\0');
    expect(await next).toEqual({ value: "new" });
  };
  await withCleanup(
    run,
    () => pipe.close(),
    () => read.end(),
    () => write.end(),
  );
});

it("rejects a pending command when its pipe closes", async () => {
  const read = new PassThrough();
  const write = new PassThrough();
  const pipe = chromiumPipe({ read, write });
  const pending = pipe.send(
    "Target.getTargets",
    {},
    new AbortController().signal,
  );
  read.end();
  const outcome = await Promise.race([
    pending.catch((error) => error.message),
    Bun.sleep(100).then(() => "left waiting"),
  ]);
  expect(outcome).toBe("Electron debugging pipe closed");
  pipe.close();
  write.end();
});
