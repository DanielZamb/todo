import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import {
  formatPositionScenarios,
  isPositionKey,
  listPositionScenarios,
  oneSided,
  type PositionRule,
  pointerRules,
  positionRules,
  positionSteps,
  scenariosDirectory,
  stepRules,
} from "../src/position-scenarios.ts";

const fixture = (name: string) =>
  readFileSync(
    new URL(`../fixtures/position-scenarios/${name}`, import.meta.url),
    "utf8",
  );

/** Every two-sided Scenario that compares an Operation-log position today. A new one is added here, on purpose. */
const listed = [
  "cli-m53-quick-add",
  "cli-m54-set-recurrence",
  "cli-m56-review-export-obsidian",
  "cli-m63-transfer",
  "cli-profile-scope",
  "cli-rm-force",
  "cli-rm-force-snapshots",
  "http-m51-catalog-views-ordinary",
  "http-m54-series-occurrences",
  "http-m55-dependencies",
  "http-m61-attachments",
  "http-m62-batch-edit",
  "http-m62-import",
  "http-m63-transfer",
  "http-m65-delete",
  "http-m65-delete-cut",
  "http-m65-delete-rules",
  "http-m65-lookup",
  "http-m65-sse-revoke",
  "m2-9-task-core",
  "m4-2-cli-task-versions",
  "m52-cli-legacy-search",
  "m7-9-missing-targets",
  "m7-9-refused-delete",
];
/** Two-sided Scenarios that compare no position at all. A new Scenario of this kind is added here, on purpose. */
const positionless = [
  "cli-m66-candidate-identity",
  "cli-m66-reset-passphrase",
  "http-m53-quick-add",
  "m2-9-scoped-token",
  "m6-5-profile-list",
];
/** Scenarios with no candidate 15 side. */
const onlyRewrite = [
  "http-m54-catalog-stamp-upgrade",
  "http-m63-catalog-stamp-upgrade",
  "http-m63-purge-contract",
  "http-m66-catalog-stamp-upgrade",
  "m48-electron-task-history",
];

const files = readdirSync(scenariosDirectory)
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -".json".length))
  .sort();

it("lists today's two-sided Scenarios that compare a position, as literals", () => {
  expect(listPositionScenarios().map(({ scenario }) => scenario)).toEqual(
    listed,
  );
  expect(listed).toHaveLength(24);
});

it("pins every step of the list and the rules that put it there", () => {
  const scenarios = listPositionScenarios();
  expect(formatPositionScenarios(scenarios)).toBe(fixture("list.txt"));
  expect(formatPositionScenarios(scenarios, true)).toBe(fixture("why.txt"));
  expect(scenarios.reduce((n, { steps }) => n + steps.length, 0)).toBe(436);
});

it("classifies every Scenario file: listed, one-sided or position-free, and nothing else", () => {
  expect([...oneSided.keys()].sort()).toEqual(onlyRewrite);
  for (const reason of oneSided.values())
    expect(reason.length).toBeGreaterThan(40);
  expect([...listed, ...positionless, ...onlyRewrite].sort()).toEqual(files);
  for (const id of positionless) {
    const document = JSON.parse(
      readFileSync(new URL(`${id}.json`, scenariosDirectory), "utf8"),
    );
    expect(positionSteps(document)).toEqual([]);
  }
  // A one-sided Scenario may compare a position (the catalogs do), but it is not listed.
  expect(
    positionSteps(
      JSON.parse(
        readFileSync(
          new URL("http-m63-purge-contract.json", scenariosDirectory),
          "utf8",
        ),
      ),
    ).length,
  ).toBeGreaterThan(0);
});

it("reads each step's id from the Scenario and lists the steps in the order they run", () => {
  for (const { scenario, steps } of listPositionScenarios()) {
    const document = JSON.parse(
      readFileSync(new URL(`${scenario}.json`, scenariosDirectory), "utf8"),
    ) as { steps: { id: string }[] };
    const order = document.steps.map(({ id }) => id);
    const at = steps.map(({ id }) => order.indexOf(id));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    for (const { rules } of steps)
      expect(rules.every((rule) => positionRules.includes(rule))).toBe(true);
  }
});

const rulesOf = (step: unknown): PositionRule[] => stepRules(step);

it("operation-position: a write's answer carries the position, in an expectation, a capture, a tie or a binding", () => {
  expect(pointerRules("/body/operation_position")).toEqual([
    "operation-position",
  ]);
  expect(
    rulesOf({ expect: [{ path: "/body/operation_position/generation" }] }),
  ).toEqual(["operation-position"]);
  expect(rulesOf({ capture: ["/output/value/operation_position"] })).toEqual([
    "operation-position",
  ]);
  expect(
    rulesOf({
      equalsCapture: [{ path: "/body/x", from: "/body/operation_position" }],
    }),
  ).toEqual(["operation-position"]);
  expect(
    rulesOf({
      equalsCapture: [{ path: "/body/operation_position", from: "/body/x" }],
    }),
  ).toEqual(["operation-position"]);
  expect(
    rulesOf({
      expect: [
        {
          path: "/body/x",
          bindings: [
            { valuePath: "/operation_position", step: "a", path: "/body/v" },
          ],
        },
      ],
    }),
  ).toEqual(["operation-position"]);
  expect(
    rulesOf({
      bindings: [
        { inputPath: "/json/x", step: "a", path: "/operation_position" },
      ],
    }),
  ).toEqual(["operation-position"]);
  expect(
    rulesOf({
      expect: [
        {
          path: "/body/x",
          bindings: [
            { valuePath: "/v", step: "a", path: "/operation_position" },
          ],
        },
      ],
    }),
  ).toEqual(["operation-position"]);
});

it("seq-field: a row, event or frame of the Operation log, by any seq-named segment and no other", () => {
  for (const pointer of [
    "/body/0/seq",
    "/frame/data/seq",
    "/body/0/event/original_seq",
    "/body/seq_before",
    "/body/seq_after",
    "/query/known_seq",
  ])
    expect(pointerRules(pointer)).toContain("seq-field");
  for (const pointer of [
    "/body/sequence",
    "/body/sequences/0",
    "/body/seqs",
    "/body/subsequent",
    // A difference of two positions is not a position (D0c); a key that merely holds a `seq` segment is none until it is named in position-key.ts.
    "/body/seq_delta",
    "/body/x_seq_y",
    "/body/title",
    "",
    "/",
  ])
    expect(pointerRules(pointer)).toEqual([]);
  expect(rulesOf({ expect: [{ path: "/rows/3/seq" }] })).toEqual(["seq-field"]);
});

it("position-field: the catalog's position and the generation it was read at", () => {
  expect(rulesOf({ expect: [{ path: "/body/position" }] })).toEqual([
    "position-field",
  ]);
  expect(
    rulesOf({
      bindings: [
        { inputPath: "/query/known_generation", step: "a", path: "/body/g" },
      ],
    }),
  ).toEqual(["position-field"]);
  expect(pointerRules("/body/positions")).toEqual([]);
});

it("last-event-id: a stream's resume position, in an answer or in what the step sends", () => {
  expect(rulesOf({ expect: [{ path: "/lastEventId" }] })).toEqual([
    "last-event-id",
  ]);
  expect(rulesOf({ input: { kind: "open", lastEventId: "7" } })).toEqual([
    "last-event-id",
  ]);
  expect(
    rulesOf({ input: { kind: "open", headers: { "Last-Event-ID": "7" } } }),
  ).toEqual(["last-event-id"]);
  expect(
    rulesOf({ input: { kind: "open", headers: { "x-other": "7" } } }),
  ).toEqual([]);
});

it("seq-offset: an expected value bound to another step's position plus an offset", () => {
  expect(
    rulesOf({
      expect: [
        {
          path: "/body",
          bindings: [
            { valuePath: "/body", step: "a", path: "/b", seqOffset: 1 },
          ],
        },
      ],
    }),
  ).toEqual(["seq-offset"]);
  expect(
    rulesOf({
      expect: [
        {
          path: "/body",
          bindings: [{ valuePath: "/body", step: "a", path: "/b" }],
        },
      ],
    }),
  ).toEqual([]);
});

it("position-input: rows after a position, bound or literal", () => {
  expect(
    rulesOf({
      bindings: [{ inputPath: "/since", step: "a", path: "/body/n" }],
    }),
  ).toEqual(["position-input"]);
  expect(rulesOf({ input: { kind: "other", since: 4 } })).toEqual([
    "position-input",
  ]);
  expect(
    rulesOf({
      bindings: [{ inputPath: "/sincerely", step: "a", path: "/body/n" }],
    }),
  ).toEqual([]);
});

it("audit-span: no longer a rule, since the step kind is retired (a build's operation count is its own)", () => {
  expect(positionRules).not.toContain("audit-span");
  expect(rulesOf({ input: { kind: "audit-span" } })).toEqual([]);
  expect(rulesOf({ input: { kind: "audit-spanner" } })).toEqual([]);
});

it("rejection-rows: rows carry seq unless the step leaves it out and names no since", () => {
  for (const kind of ["auth-rejections", "rejections"]) {
    expect(rulesOf({ input: { kind } })).toEqual(["rejection-rows"]);
    expect(rulesOf({ input: { kind, bare: false } })).toEqual([
      "rejection-rows",
    ]);
    expect(rulesOf({ input: { kind, bare: true } })).toEqual([]);
    expect(rulesOf({ input: { kind, bare: true, since: 3 } })).toEqual([
      "position-input",
      "rejection-rows",
    ]);
    expect(
      rulesOf({
        input: { kind, bare: true },
        bindings: [{ inputPath: "/since", step: "a", path: "/body/n" }],
      }),
    ).toEqual(["position-input", "rejection-rows"]);
  }
  expect(rulesOf({ input: { kind: "other-rejections" } })).toEqual([]);
});

it("literal-position: an expected literal that holds a position key at any depth, when its pointer names none", () => {
  const holds = (value: unknown, path = "/body") =>
    rulesOf({ expect: [{ path, value }] });
  // The whole reply written out: an object, a nested object, an array of objects, whatever the depth.
  expect(holds({ operation_position: { generation: "g", seq: 3 } })).toEqual([
    "literal-position",
  ]);
  expect(holds({ a: { b: [{ c: { original_seq: 1 } }] } })).toEqual([
    "literal-position",
  ]);
  expect(holds([{ seq: 1 }])).toEqual(["literal-position"]);
  const keys = [
    "operation_position",
    "seq",
    "original_seq",
    "seq_before",
    "known_seq",
    "position",
    "known_generation",
    "lastEventId",
  ];
  for (const key of keys)
    expect(holds({ [key]: 1 }), key).toEqual(["literal-position"]);
  // Not a position: a longer word, a value that merely says so, a text, a null, a number, an empty list.
  for (const value of [
    { sequence: 1 },
    { seqs: 1 },
    { positions: 1 },
    { title: "seq" },
    { text: "operation_position" },
    null,
    "seq",
    3,
    [],
  ])
    expect(holds(value), JSON.stringify(value)).toEqual([]);
  // An expectation whose pointer already names a position is covered by that rule alone.
  expect(holds({ seq: 3 }, "/body/operation_position")).toEqual([
    "operation-position",
  ]);
  expect(holds({ seq: 3 }, "/body/seq")).toEqual(["seq-field"]);
  // The literal and the pointer agree on what a position key is.
  for (const key of [...keys, "sequence", "seqs", "positions", "version"])
    expect(isPositionKey(key), key).toBe(pointerRules(`/${key}`).length > 0);
  // Only the expected literal is read: a bytes template or a binding is not.
  expect(
    rulesOf({
      expect: [
        { path: "/body", bytes: ["seq", { step: "a", path: "/body/n" }] },
      ],
    }),
  ).toEqual([]);
  // It comes after the other rules, in the order of positionRules.
  expect(
    rulesOf({
      input: { kind: "auth-rejections" },
      expect: [{ path: "/body", value: { seq: 1 } }],
    }),
  ).toEqual(["rejection-rows", "literal-position"]);
  // The three steps it adds today, each in a Scenario that is already listed, and no Scenario it adds.
  const rulesAt = (scenario: string, step: string) =>
    listPositionScenarios()
      .find((each) => each.scenario === scenario)
      ?.steps.find(({ id }) => id === step)?.rules;
  expect(rulesAt("cli-m54-set-recurrence", "history")).toEqual([
    "literal-position",
  ]);
  expect(rulesAt("http-m61-attachments", "history-a-repeat")).toEqual([
    "literal-position",
  ]);
  expect(rulesAt("http-m62-import", "close-conflict-history-repeat")).toEqual([
    "literal-position",
  ]);
});

it("reports the rules of a step in the order of positionRules and nothing for a step that compares none", () => {
  expect(
    rulesOf({
      input: { kind: "auth-rejections" },
      expect: [{ path: "/rows/0/seq" }, { path: "/lastEventId" }],
    }),
  ).toEqual(["seq-field", "last-event-id", "rejection-rows"]);
  expect(rulesOf({ expect: [{ path: "/body/title", value: "x" }] })).toEqual(
    [],
  );
  expect(rulesOf({})).toEqual([]);
  expect(rulesOf(null)).toEqual([]);
  expect(
    positionSteps({
      steps: [
        { id: "a", expect: [{ path: "/body/title" }] },
        { id: "b", expect: [{ path: "/body/operation_position/seq" }] },
        { expect: [{ path: "/body/seq" }] },
      ],
    }),
  ).toEqual([{ id: "b", rules: ["operation-position", "seq-field"] }]);
  expect(positionSteps(undefined)).toEqual([]);
});

it("formats one line per Scenario, or one per step with --why, tab separated", () => {
  const scenarios = [
    {
      scenario: "a",
      steps: [
        { id: "x", rules: ["seq-field"] as const },
        { id: "y", rules: ["position-input", "rejection-rows"] as const },
      ],
    },
    { scenario: "b", steps: [{ id: "z", rules: ["last-event-id"] as const }] },
  ];
  expect(formatPositionScenarios(scenarios)).toBe("a\tx,y\nb\tz\n");
  expect(formatPositionScenarios(scenarios, true)).toBe(
    "a\tx\tseq-field\na\ty\tposition-input,rejection-rows\nb\tz\tlast-event-id\n",
  );
});
