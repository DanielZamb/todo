import { expect, it } from "@effect/vitest";
import { registeredNormalization } from "../src/oracle-volatility.ts";
import { loadScenario } from "../src/scenario.ts";

const scenario = await loadScenario(
  new URL("../scenarios/cli-m53-quick-add.json", import.meta.url),
);
const receiptClock = "/output/value/generated_at";

it("registers the receipt clock for the observed Quick add inputs only", () => {
  expect(scenario.normalize.length).toBe(13);
  for (const { step: id, path } of scenario.normalize) {
    const step = scenario.steps.find((row) => row.id === id);
    if (!step) throw new Error(id);
    expect(path).toBe(receiptClock);
    expect(registeredNormalization(step, path, scenario.id)).toBeDefined();

    const unrelated = {
      ...step,
      input: { output: "json", argv: ["add", "--unobserved-option"] },
    };
    expect(
      registeredNormalization(unrelated, path, scenario.id),
    ).toBeUndefined();
    expect(
      registeredNormalization({ ...step, id: "unobserved" }, path, scenario.id),
    ).toBeUndefined();
    expect(
      registeredNormalization(
        step,
        "/output/value/task/created_at",
        scenario.id,
      ),
    ).toBeUndefined();
  }
});
