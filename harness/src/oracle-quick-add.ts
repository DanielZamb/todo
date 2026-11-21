import { isDeepStrictEqual } from "node:util";
import type { ScenarioStep } from "./scenario.ts";

const cases = [
  [
    "draft",
    0,
    [
      "--parse",
      "Buy",
      "oat",
      "milk",
      "2031-02-10",
      "scheduled:2031-02-09",
      "p1",
      "@Groceries",
      "#Errands",
      "#errands",
    ],
  ],
  ["empty", 2, ["--parse="]],
  ["too-long", 2, [`--parse=${"x".repeat(2001)}`]],
  ["missing-title", 2, []],
  ["title-and-parse", 2, ["literal", "--parse", "draft"]],
  ["whitespace", 2, ["--parse", "  "]],
  ["metadata-only", 2, ["--parse", "p1", "@Groceries", "#errands"]],
  ["parse-first", 2, ["--parse", "Pay", "p1", "p2", "--due", "bad"]],
  ["bad-hour", 2, ["--parse", "Pay", "2031-02-10", "13pm"]],
  [
    "dependency-preflight",
    2,
    [
      "--parse",
      "Pay",
      "invoice",
      "--depends-on",
      "same",
      "--depends-on",
      "same",
    ],
  ],
  [
    "overrides",
    0,
    [
      "--parse=Send",
      "invoice",
      "2031-02-10",
      "scheduled:2031-02-09",
      "p1",
      "@Draft",
      "#Original",
      "#Both",
      "--due",
      "2031-03-03",
      "--scheduled",
      "2031-03-02",
      "--priority",
      "P4",
      "--project",
      "Actual",
      "--tag",
      "both, New",
    ],
  ],
  [
    "clears",
    0,
    [
      "--parse",
      "Clear",
      "draft",
      "dates",
      "2031-02-10",
      "scheduled:2031-02-09",
      "@Draft",
      "#parsed",
      "--due=",
      "--scheduled=",
      "--project=",
      "--tag=",
    ],
  ],
  ["literal", 0, ["literal", "p1", "2031-03-03"]],
] as const;
const routing = [
  "--profile",
  "quick-fixture",
  "--credential-profile",
  "m53-session",
  "--format",
  "json",
];

export function quickAddReceiptExit(step: ScenarioStep) {
  const match = cases.find(([id]) => id === step.id);
  if (!match) return undefined;
  const [, exitCode, args] = match;
  return isDeepStrictEqual(step.input, {
    argv: ["add", ...args, ...routing],
    output: "json",
  })
    ? exitCode
    : undefined;
}
