import { expect, it } from "@effect/vitest";
import {
  blockedCompleteSegments,
  boundaries,
  checkboxStep,
  completeSteps,
  conflictSegments,
  dependencySegments,
  expectedTitlesFor,
  isSegmentedJourney,
  journeys,
  reopenCancelledSegments,
  rowName,
  searchEscapeSegments,
  searchFenceSegments,
  searchSegments,
  seeds,
  segmentsFor,
  seriesConflictSegments,
  seriesSteps,
  signIn,
} from "../scripts/electron/candidate/journeys.ts";
import { decodeScenario } from "../src/index.ts";

const rows = { "Parity save": "P3 Parity save Dec 7" };
const scenario = (side: "candidate" | "rewrite", steps: readonly unknown[]) =>
  decodeScenario({
    id: "j",
    boundary: boundaries[side],
    normalize: [],
    steps,
  } as never);

it("decodes every Series journey for both builds as Driver steps", () => {
  for (const side of ["candidate", "rewrite"] as const)
    for (const journey of [
      "series-create",
      "series-save",
      "series-skip",
      "series-monthly-date",
      "series-monthly-position",
      "series-start-date",
    ] as const)
      expect(
        scenario(side, seriesSteps(side, journey, rows)).steps.length,
      ).toBeGreaterThanOrEqual(4);
  expect(
    scenario(
      "rewrite",
      seriesSteps("rewrite", "series-initial-dependency", rows),
    ).steps.length,
  ).toBeGreaterThanOrEqual(6);
  expect(scenario("rewrite", signIn).steps).toHaveLength(3);
  for (const side of ["candidate", "rewrite"] as const)
    expect(scenario(side, completeSteps({}, side)).steps).toHaveLength(5);
});

it("names a row by its own label on the rewrite and by its resolved content on candidate 15", () => {
  expect(rowName("rewrite", "Parity save", rows)).toBe("Open Parity save");
  expect(rowName("candidate", "Parity save", rows)).toBe(
    "P3 Parity save Dec 7",
  );
});

it("toggles a weekday as a checkbox on candidate 15 and as a button on the rewrite: one step list each", () => {
  const toggle = (side: "candidate" | "rewrite") => {
    const found = seriesSteps(side, "series-save", rows).find(
      (step) => step.id === "toggle-tuesday",
    );
    expect(found).toBeDefined();
    const input = found?.input as { role: string } | undefined;
    return input?.role;
  };
  expect(toggle("candidate")).toBe("checkbox");
  expect(toggle("rewrite")).toBe("button");
});

it("seeds Series Tasks through the public CLI: add, then attach the rule on the ordinary edit", () => {
  expect(seeds("series-create").map((seed) => seed.argv[0])).toEqual(["add"]);
  const save = seeds("series-save");
  expect(save.map((seed) => seed.argv[0])).toEqual(["add", "edit"]);
  expect(save[1]?.argv).toContain("{id}");
  expect(save[1]?.argv.join(" ")).toContain("FREQ=WEEKLY;BYDAY=MO,WE,FR");
});

it("lists every journey and seeds each", () => {
  for (const journey of journeys)
    expect(seeds(journey).length).toBeGreaterThan(0);
});

const conflictRows = { "Prepare launch notes": "P1 Prepare launch notes" };
const stepsOf = (
  segment: { steps: readonly unknown[] } | { cli: readonly string[] },
) =>
  "steps" in segment
    ? (segment.steps as readonly {
        id: string;
        input: { role: string; name: string; text?: string };
      }[])
    : [];

it("seeds the conflict journey with candidate 16's fixture title at Version 1", () => {
  expect(seeds("conflict")).toEqual([
    { role: "conflict", argv: ["add", "Prepare launch notes"] },
  ]);
});

const kinds = (segments: readonly object[]) =>
  segments.map((segment) =>
    "steps" in segment
      ? "steps"
      : "cli" in segment
        ? "cli"
        : "focus" in segment
          ? "focus"
          : "key",
  );

it("starts the stale write the same way on both builds: retitle, then another client's edit through the CLI at Version 1", () => {
  for (const side of ["candidate", "rewrite"] as const) {
    const segments = conflictSegments(side, conflictRows);
    expect(
      stepsOf(segments[0] as never).map(({ id, input }) => [
        id,
        input.name,
        input.text,
      ]),
    ).toEqual([
      [
        "open-task",
        side === "rewrite"
          ? "Open Prepare launch notes"
          : "P1 Prepare launch notes",
        undefined,
      ],
      ["retitle", "Title", "Prepare launch notes for the pilot group"],
    ]);
    expect(segments[1]).toEqual({
      cli: [
        "edit",
        "{id}",
        "--expected-version",
        "1",
        "--title",
        "Prepare release notes",
      ],
    });
    for (const segment of segments)
      if ("steps" in segment)
        expect(scenario(side, segment.steps).steps.length).toBeGreaterThan(0);
  }
});

it("resolves in candidate 15's dialog in one segment, keeping Your change", () => {
  const segments = conflictSegments("candidate", conflictRows);
  expect(kinds(segments)).toEqual(["steps", "cli", "steps"]);
  expect(
    stepsOf(segments[2] as never).map(
      ({ id, input }) => `${id}:${input.role}:${input.name}`,
    ),
  ).toEqual([
    "save-stale:button:Save changes",
    "conflict-dialog:dialog:Resolve task conflict",
    "choose-mine:radio:Your change",
    "save-resolution:button:Save resolution",
    "conflict-closed:dialog:Resolve task conflict",
  ]);
});

it("opens the rewrite's view three times, asserting focus each time: the heading on open, the opener after Escape and after Back", () => {
  const segments = conflictSegments("rewrite", conflictRows);
  expect(kinds(segments)).toEqual([
    "steps",
    "cli",
    "steps",
    "steps",
    "focus",
    "key",
    "steps",
    "focus",
    "steps",
    "focus",
    "steps",
    "focus",
    "steps",
  ]);
  const heading = { role: "heading", name: "Resolve task conflict" };
  const opener = { role: "button", name: "Review conflict" };
  expect(
    segments
      .filter((segment) => "focus" in segment)
      .map((segment) => (segment as { focus: unknown }).focus),
  ).toEqual([heading, opener, heading, opener]);
  expect(segments[5]).toEqual({ key: "Escape" });
  const named = (index: number) =>
    stepsOf(segments[index] as never).map(
      ({ id, input }) => `${id}:${input.role}:${input.name}`,
    );
  expect(named(2)).toEqual(["save-stale:button:Save changes"]);
  expect(named(3)).toEqual([
    "review-conflict-1:button:Review conflict",
    "conflict-view-1:heading:Resolve task conflict",
  ]);
  expect(named(6)).toEqual([
    "conflict-closed-escape:heading:Resolve task conflict",
  ]);
  expect(named(10)).toEqual([
    "back:button:Back to the Task",
    "conflict-closed-back:heading:Resolve task conflict",
  ]);
  expect(named(12)).toEqual([
    "review-conflict-3:button:Review conflict",
    "conflict-view-3:heading:Resolve task conflict",
    "choose-mine:radio:Your change",
    "save-resolution:button:Save resolution",
    "conflict-closed-saved:heading:Resolve task conflict",
  ]);
  for (const segment of segments)
    if ("steps" in segment)
      expect(scenario("rewrite", segment.steps).steps.length).toBeGreaterThan(
        0,
      );
});

it("reads the focused element by role and name, and says where focus is when it is not where the journey expects", async () => {
  const { activeElementExpression, focusMismatch } = await import(
    "../scripts/electron/candidate/focus-check.ts"
  );
  const read = (active: object | null) => {
    const body = {};
    const document = { body, activeElement: active === null ? body : active };
    return new Function("document", `return ${activeElementExpression}`)(
      document,
    );
  };
  const element = (
    tagName: string,
    text: string,
    attributes: Record<string, string> = {},
  ) => ({
    tagName,
    textContent: text,
    getAttribute: (name: string) => attributes[name] ?? null,
  });
  expect(read(element("H1", "  Resolve task\n conflict "))).toEqual({
    role: "heading",
    name: "Resolve task conflict",
  });
  expect(read(element("BUTTON", "Review conflict"))).toEqual({
    role: "button",
    name: "Review conflict",
  });
  expect(
    read(element("BUTTON", "x", { "aria-label": "Back to tasks" })),
  ).toEqual({ role: "button", name: "Back to tasks" });
  expect(read(element("BUTTON", "Your change", { role: "radio" }))).toEqual({
    role: "radio",
    name: "Your change",
  });
  expect(read(null)).toEqual({ role: "none", name: "" });
  const expected = { role: "heading", name: "Resolve task conflict" };
  expect(focusMismatch(expected, expected)).toBeUndefined();
  expect(
    focusMismatch({ role: "button", name: "Review conflict" }, expected),
  ).toBe(
    'Focus is on button "Review conflict", expected heading "Resolve task conflict"',
  );
  expect(focusMismatch({ role: "heading", name: "Other" }, expected)).toContain(
    "expected heading",
  );
  expect(focusMismatch(undefined, expected)).toBe(
    'Focus is on nothing, expected heading "Resolve task conflict"',
  );
});

it("serves each CLI request of the client once, in order, and waits for a line that is still being written", async () => {
  const { newRequests, withTask, cliDone } = await import(
    "../scripts/electron/candidate/cli-requests.ts"
  );
  const line = (n: number) =>
    JSON.stringify({
      kind: "cli-request",
      n,
      argv: ["edit", "{id}", String(n)],
    });
  const other = JSON.stringify({ kind: "capture", name: "x" });
  const stdout = `${other}\n${line(1)}\n${line(2)}\n${line(3).slice(0, -1)}`;
  expect(newRequests(stdout, new Set()).map((request) => request.n)).toEqual([
    1, 2,
  ]);
  expect(newRequests(stdout, new Set([1])).map((request) => request.n)).toEqual(
    [2],
  );
  expect(
    newRequests(`${stdout}}\n`, new Set([1, 2])).map((request) => request.n),
  ).toEqual([3]);
  expect(withTask(["edit", "{id}", "--title", "{id}x"], "abc")).toEqual([
    "edit",
    "abc",
    "--title",
    "{id}x",
  ]);
  expect(cliDone(4)).toBe("cli-done 4");
});

it("seeds the Series conflict journey as a weekly Series at Version 2: add, then the ordinary edit that attaches the rule", () => {
  const seeds2 = seeds("conflict-series");
  expect(seeds2.map((seed) => seed.argv[0])).toEqual(["add", "edit"]);
  expect(seeds2[0]?.argv).toEqual([
    "add",
    "Review the release metrics",
    "--scheduled",
    "2026-12-07",
  ]);
  expect(seeds2[1]?.argv.slice(0, 4)).toEqual([
    "edit",
    "{id}",
    "--expected-version",
    "1",
  ]);
  expect(seeds2[1]?.argv.join(" ")).toContain("FREQ=WEEKLY;BYDAY=MO,WE,FR");
});

it("runs the Series conflict on the rewrite only: the dialog adds Tuesday, another client sets Sunday at Version 2, Save Series, Review conflict, keep Your change", () => {
  const segments = seriesConflictSegments("rewrite", {
    "Review the release metrics": "x",
  });
  expect(segments).toHaveLength(3);
  const named = (index: number) =>
    stepsOf(segments[index] as never).map(
      ({ id, input }) => `${id}:${input.role}:${input.name}`,
    );
  expect(named(0)).toEqual([
    "open-task:button:Open Review the release metrics",
    "open-recurrence:button:Recurrence",
    "series-dialog:dialog:Series recurrence",
    "toggle-tuesday:button:Tue",
  ]);
  const cli = (segments[1] as { cli: readonly string[] }).cli;
  expect(cli.slice(0, 4)).toEqual(["edit", "{id}", "--expected-version", "2"]);
  expect(JSON.parse(cli[5] as string)).toEqual({
    dtstart: { kind: "date", date: "2026-12-07" },
    rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU",
    exdate: [],
  });
  expect(named(2)).toEqual([
    "save-series:button:Save Series",
    "review-conflict:button:Review conflict",
    "conflict-view:heading:Resolve task conflict",
    "choose-mine:radio:Your change",
    "save-resolution:button:Save resolution",
    "dialog-closed:dialog:Series recurrence",
  ]);
  for (const segment of segments)
    if ("steps" in segment)
      expect(scenario("rewrite", segment.steps).steps.length).toBeGreaterThan(
        0,
      );
  expect(() => seriesConflictSegments("candidate", {})).toThrow(
    /no candidate 15 arm/,
  );
});

it("reads the editor's Task id from its record, its version text and whether Task actions is enabled", async () => {
  const { editorState } = await import(
    "../scripts/electron/candidate/editor-wait.ts"
  );
  // The trigger is icon-only today: its name is its aria-label and its text is empty.
  const button = {
    textContent: "",
    disabled: false,
    getAttribute: (name: string): string | null =>
      name === "aria-label" ? "Task actions" : null,
  };
  const header = { querySelectorAll: () => [button] };
  const read = (id: string | null, enabled = true) => {
    const editor = {
      querySelector: (selector: string) =>
        selector === ":scope > header"
          ? header
          : selector === ".task-id-record code" && id !== null
            ? { textContent: id }
            : null,
    };
    button.disabled = !enabled;
    const document = {
      querySelector: (selector: string) =>
        selector.includes(".task-version")
          ? { textContent: "open · Version 1" }
          : selector.startsWith("section[")
            ? editor
            : null,
    };
    return new Function("document", `return ${editorState}`)(document);
  };
  expect(read("20467970-9b47-4547-815c-bfd164f78067")).toEqual({
    text: "open · Version 1",
    taskId: "20467970-9b47-4547-815c-bfd164f78067",
    enabled: true,
  });
  // No record in the editor: no id (the old selector looked in the header and found nothing here either).
  expect(read(null).taskId).toBeNull();
  expect(read("abc", false).enabled).toBe(false);
  // A trigger named by its text instead (the older markup) is found too.
  button.textContent = " Task actions ";
  button.getAttribute = () => null;
  expect(read("abc").enabled).toBe(true);
  // Neither name: no trigger, so never enabled.
  button.textContent = "More";
  expect(read("abc").enabled).toBe(false);
});

// The Dependency journey (P1 8ee817a3): three Tasks at Version 1, the dialog on the last one.
it("seeds the Dependency journey with candidate 16's three Tasks, the one that is opened last", () => {
  expect(seeds("dependency")).toEqual([
    { role: "blocker", argv: ["add", "Write the release checklist"] },
    { role: "other", argv: ["add", "Publish the launch post"] },
    { role: "dependent", argv: ["add", "Prepare launch notes"] },
  ]);
});

const label = (segment: object) =>
  "steps" in segment
    ? (
        segment.steps as readonly {
          id: string;
          input: { role: string; name: string };
        }[]
      ).map(({ id, input }) => `${id}:${input.role}:${input.name}`)
    : "checkbox" in segment
      ? [`checkbox:${segment.checkbox}`]
      : "focus" in segment
        ? [`focus:${JSON.stringify(segment.focus)}`]
        : ["other"];

it("runs the Dependency journey on the rewrite: the tab, the dialog, add, add, remove, then a refused loop", () => {
  const segments = dependencySegments("rewrite", {
    "Prepare launch notes": "x",
  });
  expect(segments.flatMap(label)).toEqual([
    "open-task:button:Open Prepare launch notes",
    "open-dependencies:tab:Dependencies",
    "open-dialog:button:Add dependency",
    "dependency-dialog:dialog:Prepare launch notes depends on…",
    'focus:{"role":"textbox","name":"Search Tasks in this Profile"}',
    "search-checklist:textbox:Search Tasks in this Profile",
    "checkbox:Write the release checklist",
    "added-checklist:StaticText:Dependency added",
    "search-post:textbox:Search Tasks in this Profile",
    "checkbox:Publish the launch post",
    "added-post:StaticText:Dependency added",
    "checkbox:Write the release checklist",
    "removed-checklist:StaticText:Dependency removed",
    "direction-blocks:radio:Blocks",
    "checkbox:Publish the launch post",
    "loop-refused:StaticText:This Dependency would create a loop. Choose another Task.",
    "dismiss:button:Dismiss",
    "close:button:Close",
    "dialog-closed:dialog:Prepare launch notes blocks…",
    'focus:{"role":"button","name":"Add dependency"}',
  ]);
});

it("runs the Dependency journey on candidate 15 without the tab and the focus checks, with toggle buttons for the direction", () => {
  const segments = dependencySegments("candidate", {
    "Prepare launch notes": "P1 Prepare launch notes",
  });
  const names = segments.flatMap(label);
  expect(names).toContain("open-task:button:P1 Prepare launch notes");
  expect(names).not.toContain("open-dependencies:tab:Dependencies");
  expect(names.some((name) => name.startsWith("focus:"))).toBe(false);
  expect(names).toContain("direction-blocks:button:Blocks");
  expect(names).not.toContain("direction-blocks:radio:Blocks");
  // The same sequence of Dependency writes, whichever build.
  const writes = (side: "candidate" | "rewrite") =>
    dependencySegments(side, {})
      .flatMap(label)
      .filter((name) => name.startsWith("checkbox:"));
  expect(writes("candidate")).toEqual(writes("rewrite"));
  expect(writes("rewrite")).toEqual([
    "checkbox:Write the release checklist",
    "checkbox:Publish the launch post",
    "checkbox:Write the release checklist",
    "checkbox:Publish the launch post",
  ]);
});

it("decodes every step of the Dependency journey as Driver steps for both builds, and the row step by name", () => {
  for (const side of ["candidate", "rewrite"] as const) {
    const steps = dependencySegments(side, {}).flatMap((segment) =>
      "steps" in segment ? segment.steps : [],
    );
    expect(() => scenario(side, steps)).not.toThrow();
  }
  expect(checkboxStep("c", "Write the release checklist open")).toMatchObject({
    id: "c",
    input: {
      kind: "click",
      role: "checkbox",
      name: "Write the release checklist open",
    },
  });
});

it("covers all 6 M7-8 parity checks across search, escape, search fencing, row complete/reopen, blocked refusal, and cancelled reopen", () => {
  for (const side of ["candidate", "rewrite"] as const) {
    for (const journey of [
      "search",
      "search-escape",
      "search-fence",
      "blocked-complete",
      "reopen-cancelled",
    ] as const) {
      expect(isSegmentedJourney(journey)).toBe(true);
      const segments = segmentsFor(journey, side, {});
      for (const segment of segments)
        if ("steps" in segment)
          expect(() => scenario(side, segment.steps)).not.toThrow();
    }
  }

  expect(
    stepsOf(searchSegments("rewrite", {})[0] as never).map((s) => s.id),
  ).toContain("restore-sibling");
  const escSteps = stepsOf(searchEscapeSegments("rewrite", {})[0] as never);
  expect(escSteps.find((s) => s.id === "escape-search")?.input).toEqual({
    kind: "press",
    key: "Escape",
    role: "textbox",
    name: "Search tasks",
  });
  expect(
    searchFenceSegments("candidate", {}).map((s) => Object.keys(s)[0]),
  ).toEqual(["steps", "searchFence", "steps", "searchFence", "steps"]);
  expect(
    blockedCompleteSegments("rewrite").map((s) => Object.keys(s)[0]),
  ).toEqual([
    "groupCheck",
    "steps",
    "alertCheck",
    "steps",
    "groupCheck",
    "steps",
    "groupCheck",
  ]);
  expect(
    stepsOf(reopenCancelledSegments("candidate", {})[0] as never).map(
      (s) => s.id,
    ),
  ).toEqual([
    "open-cancelled",
    "open-reopen-menu",
    "observe-reopen",
    "reopen-task",
    "open-confirm-menu",
    "observe-open",
  ]);
  expect(
    stepsOf(reopenCancelledSegments("rewrite", {})[0] as never).map(
      (s) => s.id,
    ),
  ).toContain("observe-cancelled-v2");
  expect(expectedTitlesFor("blocked-complete")).toEqual([
    "Finish prerequisite blocker",
    "Ship blocked release",
  ]);
});

it("encodes all Series Driver extensions (combobox, spinbutton, gridcell, and initial dependency) cleanly per side", () => {
  const cDate = seriesSteps("candidate", "series-monthly-date", rows);
  const rDate = seriesSteps("rewrite", "series-monthly-date", rows);
  expect(cDate.find((s) => s.id === "preset-monthly-date")?.input).toEqual({
    kind: "select",
    role: "combobox",
    name: "Repeat",
    value: "Monthly by date",
  });
  expect(rDate.find((s) => s.id === "preset-monthly-date")?.input).toEqual({
    kind: "click",
    role: "radio",
    name: "Monthly by date",
  });
  expect(rDate.find((s) => s.id === "fill-day-of-month")?.input).toEqual({
    kind: "fill",
    role: "spinbutton",
    name: "Day of month",
    text: "15",
  });

  const startRewrite = seriesSteps("rewrite", "series-start-date", rows);
  expect(startRewrite.find((s) => s.id === "pick-day")?.input).toEqual({
    kind: "click",
    role: "gridcell",
    name: "Monday, December 14, 2026",
  });
  expect(() =>
    seriesSteps("candidate", "series-initial-dependency", rows),
  ).toThrow(/no candidate 15 arm/);
});
