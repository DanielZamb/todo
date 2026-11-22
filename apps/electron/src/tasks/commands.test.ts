import { expect, it } from "@effect/vitest";
import type { TaskCall, TaskDraft } from "./commands.ts";
import { editTask } from "./commands.ts";
import { fixtureTask } from "./task-fixture.ts";

const base = fixtureTask();
const values: TaskDraft = {
  title: base.title,
  description: base.description,
  priority: base.priority,
  energy: base.energy,
};

function sent(call: TaskCall) {
  const calls: unknown[] = [];
  const api = {
    tasks: {
      edit: (input: unknown) => {
        calls.push(input);
        return "sent";
      },
    },
  };
  call(api as never, "profile-1" as never);
  return calls;
}
const payload = (changes: object, version = 7) => [
  {
    params: { profile: "profile-1", task: base.id },
    payload: { from_version: version, changes },
  },
];

it("writes a changed Priority at the selected Version", () => {
  expect(
    sent(editTask(base, { ...values, priority: "P2" }, 7 as never)),
  ).toEqual(payload({ priority: "P2" }));
});

it("writes a changed Energy at the selected Version", () => {
  expect(sent(editTask(base, { ...values, energy: 2 }, 7 as never))).toEqual(
    payload({ energy: 2 }),
  );
});

it("writes a cleared Energy as null", () => {
  expect(sent(editTask(base, { ...values, energy: null }, 7 as never))).toEqual(
    payload({ energy: null }),
  );
});

it("sends only what changed", () => {
  expect(sent(editTask(base, values, 7 as never))).toEqual(payload({}));
  expect(
    sent(
      editTask(
        base,
        { title: "Renamed", description: null, priority: "P4", energy: 5 },
        9 as never,
      ),
    ),
  ).toEqual(
    payload(
      { title: "Renamed", description: null, priority: "P4", energy: 5 },
      9,
    ),
  );
});
