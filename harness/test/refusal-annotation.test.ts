import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import {
  ambiguousProfileMessages,
  printsAmbiguousProfileMessage,
} from "../src/refusal-annotation.ts";
import { decodeScenario } from "../src/scenario.ts";

/**
 * A CLI step that prints "Profile not found; ..." or "target Profile not found; ..." names why it failed (`refusal: "server" | "local" | "absent"`):
 * the rewrite must record a row for the first and no build writes one for the other two, and the output cannot tell them apart. No default: a step that prints
 * one of the messages and says nothing fails this file.
 */
const directory = new URL("../scenarios/", import.meta.url);
const scenarios = readdirSync(directory)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((name) => ({
    id: name.slice(0, -".json".length),
    steps: (
      JSON.parse(readFileSync(new URL(name, directory), "utf8")) as {
        steps: { id: string; surface: string; refusal?: string }[];
      }
    ).steps,
  }));

const printing = scenarios.flatMap(({ id, steps }) =>
  steps
    .filter((step) => printsAmbiguousProfileMessage(step))
    .map((step) => ({ scenario: id, step: step.id, refusal: step.refusal })),
);

it("names `server`, `local` or `absent` on every step that prints an ambiguous Profile message: none is left to a default", () => {
  expect(printing.filter(({ refusal }) => refusal === undefined)).toEqual([]);
  expect(
    printing.every(
      ({ refusal }) =>
        refusal === "server" || refusal === "local" || refusal === "absent",
    ),
  ).toBe(true);
});

it("finds those steps in exactly three Scenarios, 47 in all: 41, 4 and 2", () => {
  const counts: Record<string, number> = {};
  for (const { scenario } of printing)
    counts[scenario] = (counts[scenario] ?? 0) + 1;
  expect(counts).toEqual({
    "cli-m63-transfer": 4,
    "cli-profile-scope": 41,
    "cli-rm-force": 2,
  });
  expect(printing).toHaveLength(47);
});

it("says `local` for exactly the two refusals the CLI makes by itself: an Owner session naming a destination that is not there", () => {
  // `isSession(credential)` and no listed destination: apps/cli/src/task-transfer.ts:414-417, nothing is sent and nothing is written.
  expect(
    printing
      .filter(({ refusal }) => refusal === "local")
      .map(({ scenario, step }) => `${scenario} ${step}`),
  ).toEqual([
    "cli-m63-transfer move-missing-destination",
    "cli-profile-scope ps-g-cli-owner-absent",
  ]);
  expect(printing.filter(({ refusal }) => refusal === "server")).toHaveLength(
    44,
  );
});

it("distinguishes the Owner's authorized lookup of a never-created Profile from Token scope denials", () => {
  expect(printing.filter(({ refusal }) => refusal === "absent")).toEqual([
    {
      scenario: "cli-rm-force",
      step: "force-missing-profile",
      refusal: "absent",
    },
  ]);
});

it("puts the annotation on no other step, and only on a CLI step", () => {
  const annotated = scenarios.flatMap(({ id, steps }) =>
    steps
      .filter((step) => step.refusal !== undefined)
      .map((step) => ({ scenario: id, step: step.id, surface: step.surface })),
  );
  expect(annotated).toHaveLength(47);
  expect(annotated.every(({ surface }) => surface === "cli")).toBe(true);
  expect(
    annotated.map(({ scenario, step }) => `${scenario} ${step}`).sort(),
  ).toEqual(printing.map(({ scenario, step }) => `${scenario} ${step}`).sort());
});

it("recognises the two messages in a literal value and in a text of bytes, and nothing else", () => {
  const text = (value: unknown) => ({ expect: [{ path: "/m", value }] });
  const bytes = (...parts: unknown[]) => ({
    expect: [{ path: "/m", bytes: parts }],
  });
  for (const message of ambiguousProfileMessages) {
    expect(printsAmbiguousProfileMessage(text(`${message} <name>`))).toBe(true);
    expect(
      printsAmbiguousProfileMessage(bytes({ step: "a", path: "/p" }, message)),
    ).toBe(true);
  }
  expect(
    printsAmbiguousProfileMessage(text("Task not found in Profile m63-a")),
  ).toBe(false);
  expect(printsAmbiguousProfileMessage(text(7))).toBe(false);
  expect(printsAmbiguousProfileMessage({ expect: [] })).toBe(false);
  expect(printsAmbiguousProfileMessage({})).toBe(false);
  expect(printsAmbiguousProfileMessage(null)).toBe(false);
});

it("is part of the Scenario schema: `server` and `local` decode, anything else does not", () => {
  const document = (refusal: unknown) => ({
    id: "refusal-fixture",
    steps: [{ id: "a", surface: "cli", input: null, expect: [], refusal }],
    normalize: [],
  });
  expect(decodeScenario(document("server")).steps[0]?.refusal).toBe("server");
  expect(decodeScenario(document("local")).steps[0]?.refusal).toBe("local");
  expect(() => decodeScenario(document("both"))).toThrow();
});
