import { expect, it } from "@effect/vitest";
import { Task } from "@todo/contract";
import { Schema } from "effect";
import { now, task } from "../../../packages/client-core/test/sync-fixture.ts";
import { receiptView, taskView } from "../src/task-output.ts";
import { withCurrent } from "../src/task-scope.ts";

const attachment = {
  id: "11111111-2222-4333-8444-555555555555",
  label: "m63-att-label",
  added_at: now,
  kind: "file",
  path: "/scratch/reference.txt",
};
const held = (list: readonly object[]) =>
  Schema.decodeUnknownSync(Task)({ ...task("held"), attachments: list });
const keys = (view: object) => Object.keys(view);

it("lists a Task's attachments in sparse mode only when there is one", () => {
  expect(keys(taskView(held([]), undefined, "sparse"))).not.toContain(
    "attachments",
  );
  expect(keys(taskView(task("held"), undefined, "sparse"))).not.toContain(
    "attachments",
  );
  const one = taskView(held([attachment]), undefined, "sparse");
  expect(one.attachments).toEqual([{ ...attachment, exists: null }]);
  // The other modes are unchanged: record shows an empty list, list only a held one.
  expect(taskView(held([]), undefined).attachments).toEqual([]);
  expect(taskView(held([]), undefined, "list").attachments).toEqual([]);
  expect(keys(taskView(task("held"), undefined, "list"))).not.toContain(
    "attachments",
  );
});

it("carries sparse attachments through a receipt and a refusal's latest", () => {
  expect(keys(receiptView(held([]), undefined, "sparse"))).not.toContain(
    "attachments",
  );
  expect(
    receiptView(held([attachment]), undefined, "sparse").attachments,
  ).toHaveLength(1);
  expect(receiptView(held([]), undefined).attachments).toEqual([]);
  const refused = (list: readonly object[], mode?: "sparse") =>
    withCurrent(4, "occ_conflict", "m", held(list), undefined, mode)
      .details as {
      latest: object;
    };
  expect(keys(refused([], "sparse").latest)).not.toContain("attachments");
  expect(keys(refused([attachment], "sparse").latest)).toContain("attachments");
  expect(keys(refused([]).latest)).toContain("attachments");
});
