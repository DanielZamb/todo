import { expect, it } from "@effect/vitest";
import { createIntents } from "../src/intents.ts";

// An Intent carried across a transfer keeps the Task its write created, so the
// outcome it settles with later still names it.
it("keeps the created Task through a transfer", async () => {
  const position = { generation: "G", seq: 12 };
  const first = createIntents({
    getThrough: () => ({ generation: "G", seq: 10 }) as never,
    publish: () => {},
  });
  const scope = {
    commit: (run: () => void) => {
      run();
      return true;
    },
    request: async () => ({ id: "made", operation_position: position }),
  };
  const submission = first
    .bind(scope as never)
    .submitIntent((() => undefined) as never, { task: "draft" as never });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const carried = await first.transfer(true);
  expect(carried.map(({ created, task }) => [created, task])).toEqual([
    ["made", "draft"],
  ]);
  const next = createIntents({
    getThrough: () => ({ generation: "G", seq: 10 }) as never,
    publish: () => {},
    confirmed: carried,
  });
  next.advance({ generation: "G", seq: 12 } as never, false);
  expect(await submission.result).toEqual({
    kind: "settled",
    operation_position: position,
    created: "made",
  });
});
