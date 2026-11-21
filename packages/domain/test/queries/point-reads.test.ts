import { expect, it } from "@effect/vitest";
import { showTask, TaskId, taskHistory } from "@todo/domain";

it("passes the exact Task id to the authorized read and returns its absence", () => {
  const id = TaskId.make("-A/1");
  const targets: TaskId[] = [];
  expect(
    showTask(id, (target) => {
      targets.push(target);
      return null;
    }),
  ).toBeNull();
  expect(
    taskHistory(id, (target) => {
      targets.push(target);
      return [];
    }),
  ).toEqual([]);
  expect(targets).toEqual(["-A/1", "-A/1"]);
});

it("propagates authority denial instead of treating it as a missing Task or Profile", () => {
  const deny = () => {
    throw new Error("Profile access denied");
  };
  const id = TaskId.make("A");
  expect(() => showTask(id, deny)).toThrow("Profile access denied");
  expect(() => taskHistory(id, deny)).toThrow("Profile access denied");
});
