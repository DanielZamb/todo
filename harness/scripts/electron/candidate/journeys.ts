import type { ScenarioStep } from "../../../src/index.ts";
import type { Focus } from "./focus-check.ts";

// The journeys both builds run through the same Driver (exact role and name, read/click/fill/absent), as
// Scenario steps. A control the Driver cannot reach on a build (a select, a spinbutton, a gridcell) has no
// step here; it is an M7-8 row (docs/units/M5-7.md), never a silent skip.
export type Side = "candidate" | "rewrite";
export const journeys = [
  "search",
  "complete",
  "series-create",
  "series-save",
  "series-skip",
  "conflict",
  "conflict-series",
  "dependency",
] as const;
export type Journey = (typeof journeys)[number];

export const passphrase = "scratch verification passphrase";
export const boundaries: Readonly<Record<Side, string>> = {
  candidate: "candidate 15 verification host: in-memory credential, host main",
  rewrite:
    "rewrite Electron harness test mode: stock main, preload and renderer under §5; scratch HOME/userData; in-memory credential and clipboard",
};
export const fixtureTitle = "Inspect the scratch fixture";
// A fixed date: a Series starts from the Task's scheduled date, so the comparison never depends on today.
export const seriesStart = "2026-12-07";
export const weeklyRule = "FREQ=WEEKLY;BYDAY=MO,WE,FR";

// The conflict journey's strings are candidate 16's conflict fixture (design/reference/c16/conflict/), so the
// rewrite's boards compare one to one with its captures: the person retitles the Task while another client
// retitles it too.
export const conflictTitle = "Prepare launch notes";
export const conflictMine = "Prepare launch notes for the pilot group";
export const conflictTheirs = "Prepare release notes";

// The Series conflict journey (rewrite arm only: candidate 15's `conflicts` has no Series rule): a weekly Series; the dialog's
// draft adds Tuesday; another client sets Sunday in its place through the CLI; the stale Save Series opens the Conflict
// resolution view in the dialog, where the rule is a choice.
export const seriesConflictTitle = "Review the release metrics";
export const seriesConflictMine = "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR";
export const seriesConflictTheirs = "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU";

// The Dependency journey (P1 8ee817a3): the dialog adds two Dependencies to "Prepare launch notes", removes one, and is refused a
// loop. The titles are candidate 16's fixture (design/reference/c16/dependencies/).
export const dependentTitle = "Prepare launch notes";
export const blockerTitle = "Write the release checklist";
export const otherTitle = "Publish the launch post";

export const sessionLabels = {
  title: (journey: Journey) =>
    ({
      "series-create": "Parity create",
      "series-save": "Parity save",
      "series-skip": "Parity skip",
      conflict: conflictTitle,
      "conflict-series": seriesConflictTitle,
      dependency: dependentTitle,
    })[journey as "series-create"] ?? fixtureTitle,
} as const;

const step = (
  id: string,
  kind: "read" | "click" | "fill" | "absent",
  role: string,
  name: string,
  text?: string,
): ScenarioStep =>
  ({
    id,
    surface: "electron",
    input: { kind, role, name, ...(text === undefined ? {} : { text }) },
    expect: [{ path: "/kind", value: kind }],
  }) as unknown as ScenarioStep;
const committed = (id: string, text: string): ScenarioStep =>
  ({
    id,
    surface: "electron",
    input: { kind: "editor-version", text },
    expect: [
      { path: "/text", value: text },
      { path: "/enabled", value: true },
    ],
  }) as unknown as ScenarioStep;

// The Scenario that signs the rewrite in; the candidate host signs in with its in-memory credential.
export const signIn: readonly ScenarioStep[] = [
  step("sign-in-title", "read", "heading", "Sign in to Todo"),
  step("passphrase", "fill", "textbox", "Passphrase", passphrase),
  step("sign-in", "click", "button", "Sign in"),
];

// The accessible name of a Task's row button: the rewrite names it `Open <title>`; candidate 15's has no
// label, so its name is its content (priority, title, metadata), which the client resolves from the
// accessibility tree by the title before the steps run (`rows`).
export const rowName = (
  side: Side,
  title: string,
  rows: Readonly<Record<string, string>>,
) => (side === "rewrite" ? `Open ${title}` : (rows[title] ?? title));

export function seriesSteps(
  side: Side,
  journey: Exclude<
    Journey,
    "search" | "complete" | "conflict" | "conflict-series"
  >,
  rows: Readonly<Record<string, string>>,
): ScenarioStep[] {
  const title = sessionLabels.title(journey);
  const open = [
    step("open-task", "click", "button", rowName(side, title, rows)),
    step("open-recurrence", "click", "button", "Recurrence"),
  ];
  if (journey === "series-create")
    return [
      ...open,
      step("create-dialog", "read", "dialog", "Create Series"),
      step("create-series", "click", "button", "Create Series"),
      step("dialog-closed", "absent", "dialog", "Create Series"),
    ];
  const dialog = step("series-dialog", "read", "dialog", "Series recurrence");
  if (journey === "series-save")
    return [
      ...open,
      dialog,
      // Candidate 15 draws the Days as checkboxes, the rewrite as buttons with aria-pressed: one step each.
      side === "candidate"
        ? step("toggle-tuesday", "click", "checkbox", "Tue")
        : step("toggle-tuesday", "click", "button", "Tue"),
      step("save-series", "click", "button", "Save Series"),
      step("dialog-closed", "absent", "dialog", "Series recurrence"),
    ];
  return [
    ...open,
    dialog,
    step("skip-occurrence", "click", "button", "Skip Occurrence"),
    step("dialog-closed", "absent", "dialog", "Series recurrence"),
  ];
}

// A journey that needs the world to change between two Driver steps is a list of segments: Driver steps, and a
// public CLI call the supervisor runs for the client (the client runs in the sandbox with no access to the
// Store). `{id}` is the Task the seed made.
export type Segment =
  | { readonly steps: readonly ScenarioStep[] }
  | { readonly cli: readonly string[] }
  // Keyboard focus, asserted (focus-check.ts), and a key pressed in the window.
  | { readonly focus: Focus }
  | { readonly key: "Escape" }
  // A click on the checkbox whose accessible name starts with this title, found when it is drawn (the Dependency dialog's rows:
  // candidate 15 names a box by its label's whole text, the Status after the title).
  | { readonly checkbox: string };

// The stale write: open the Task, retitle it, let another client retitle it (Version 2), then Save. Candidate 15
// opens its "Resolve task conflict" dialog at once; the rewrite says so in the Task details and opens the view
// from Review conflict (a documented row: dialog against heading). Both resolve by keeping "Your change".
export function conflictSegments(
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  const head: Segment[] = [
    {
      steps: [
        step(
          "open-task",
          "click",
          "button",
          rowName(side, conflictTitle, rows),
        ),
        step("retitle", "fill", "textbox", "Title", conflictMine),
      ],
    },
    {
      cli: [
        "edit",
        "{id}",
        "--expected-version",
        "1",
        "--title",
        conflictTheirs,
      ],
    },
  ];
  if (side === "candidate")
    return [
      ...head,
      {
        steps: [
          step("save-stale", "click", "button", "Save changes"),
          step("conflict-dialog", "read", "dialog", "Resolve task conflict"),
          step("choose-mine", "click", "radio", "Your change"),
          step("save-resolution", "click", "button", "Save resolution"),
          step("conflict-closed", "absent", "dialog", "Resolve task conflict"),
        ],
      },
    ];
  // The rewrite: the view opens from Review conflict and takes focus on its heading; Escape and Back to the Task
  // each close it and give focus back to the control that opened it; the third opening resolves.
  const heading = { role: "heading", name: "Resolve task conflict" } as const;
  const opener = { role: "button", name: "Review conflict" } as const;
  const open = (id: string) => [
    step(`review-conflict-${id}`, "click", "button", opener.name),
    step(`conflict-view-${id}`, "read", heading.role, heading.name),
  ];
  const closed = (id: string) =>
    step(`conflict-closed-${id}`, "absent", heading.role, heading.name);
  return [
    ...head,
    { steps: [step("save-stale", "click", "button", "Save changes")] },
    { steps: open("1") },
    { focus: heading },
    { key: "Escape" },
    { steps: [closed("escape")] },
    { focus: opener },
    { steps: open("2") },
    { focus: heading },
    {
      steps: [
        step("back", "click", "button", "Back to the Task"),
        closed("back"),
      ],
    },
    { focus: opener },
    {
      steps: [
        ...open("3"),
        step("choose-mine", "click", "radio", "Your change"),
        step("save-resolution", "click", "button", "Save resolution"),
        closed("saved"),
      ],
    },
  ];
}

// The step that checks or unchecks a Dependency row once its accessible name is known.
export const checkboxStep = (id: string, name: string) =>
  step(id, "click", "checkbox", name);

// The Dependency dialog, one run on each build: open the Task, open the dialog (the rewrite through its Dependencies tab, candidate 15
// from the editor's own button), search and check the release checklist (a Dependency added, Version 2), search and check the launch
// post (Version 3), uncheck the checklist (removed, Version 4), then, in the Blocks direction, check the launch post: it would make a loop,
// and is refused with the reason. Dismiss, Close. The two Dependencies the Task keeps are read back through the public CLI. The
// rewrite's direction is a radio group and candidate 15's a pair of toggle buttons (a documented row); the rewrite alone asserts focus.
export function dependencySegments(
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  const search = (id: string, text: string) =>
    step(id, "fill", "textbox", "Search Tasks in this Profile", text);
  const noticed = (id: string, text: string) =>
    step(id, "read", "StaticText", text);
  const searchBox = {
    role: "textbox",
    name: "Search Tasks in this Profile",
  } as const;
  const trigger = { role: "button", name: "Add dependency" } as const;
  return [
    {
      steps: [
        step(
          "open-task",
          "click",
          "button",
          rowName(side, dependentTitle, rows),
        ),
        ...(side === "rewrite"
          ? [step("open-dependencies", "click", "tab", "Dependencies")]
          : []),
        step("open-dialog", "click", trigger.role, trigger.name),
        step(
          "dependency-dialog",
          "read",
          "dialog",
          `${dependentTitle} depends on…`,
        ),
      ],
    },
    ...(side === "rewrite" ? [{ focus: searchBox } as Segment] : []),
    { steps: [search("search-checklist", "release checklist")] },
    { checkbox: blockerTitle },
    {
      steps: [
        noticed("added-checklist", "Dependency added"),
        search("search-post", "launch post"),
      ],
    },
    { checkbox: otherTitle },
    { steps: [noticed("added-post", "Dependency added")] },
    // The checklist is linked, so it is listed whatever the search says; unchecking it removes the Dependency.
    { checkbox: blockerTitle },
    {
      steps: [
        noticed("removed-checklist", "Dependency removed"),
        side === "rewrite"
          ? step("direction-blocks", "click", "radio", "Blocks")
          : step("direction-blocks", "click", "button", "Blocks"),
      ],
    },
    { checkbox: otherTitle },
    {
      steps: [
        noticed(
          "loop-refused",
          "This Dependency would create a loop. Choose another Task.",
        ),
        step("dismiss", "click", "button", "Dismiss"),
        step("close", "click", "button", "Close"),
        step("dialog-closed", "absent", "dialog", `${dependentTitle} blocks…`),
      ],
    },
    ...(side === "rewrite" ? [{ focus: trigger } as Segment] : []),
  ];
}

export function seriesConflictSegments(
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  if (side === "candidate")
    throw new Error("The Series conflict journey has no candidate 15 arm");
  const theirs = JSON.stringify({
    dtstart: { kind: "date", date: seriesStart },
    rrule: seriesConflictTheirs,
    exdate: [],
  });
  return [
    {
      steps: [
        step(
          "open-task",
          "click",
          "button",
          rowName(side, seriesConflictTitle, rows),
        ),
        step("open-recurrence", "click", "button", "Recurrence"),
        step("series-dialog", "read", "dialog", "Series recurrence"),
        step("toggle-tuesday", "click", "button", "Tue"),
      ],
    },
    {
      cli: ["edit", "{id}", "--expected-version", "2", "--recurrence", theirs],
    },
    {
      steps: [
        step("save-series", "click", "button", "Save Series"),
        step("review-conflict", "click", "button", "Review conflict"),
        step("conflict-view", "read", "heading", "Resolve task conflict"),
        step("choose-mine", "click", "radio", "Your change"),
        step("save-resolution", "click", "button", "Save resolution"),
        step("dialog-closed", "absent", "dialog", "Series recurrence"),
      ],
    },
  ];
}

// Complete and Reopen: candidate 15 has row buttons, the rewrite the Task actions menu (M7-8).
export function completeSteps(
  rows: Readonly<Record<string, string>>,
  side: Side,
): ScenarioStep[] | undefined {
  if (side === "candidate") return undefined; // the checked-in harness/fixtures/m1-7/complete.json
  return [
    step("open-fixture", "click", "button", rowName(side, fixtureTitle, rows)),
    committed("observe-open-v1", "open · Version 1"),
    step("open-complete-menu", "click", "button", "Task actions"),
    step("complete-task", "click", "menuitem", "Complete task"),
    committed("observe-done-v2", "done · Version 2"),
    step("open-reopen-menu", "click", "button", "Task actions"),
    step("observe-done", "read", "menuitem", "Reopen task"),
    step("reopen-task", "click", "menuitem", "Reopen task"),
    committed("observe-open-v3", "open · Version 3"),
    step("open-confirm-menu", "click", "button", "Task actions"),
    step("observe-open", "read", "menuitem", "Complete task"),
  ];
}

// The seeds, as CLI arguments (the profile and format flags are added by the supervisor). `{id}` is the
// Task the preceding call returned. Both builds are seeded through the same public CLI: add, then attach a
// Series through the ordinary edit (the route cli-m54-set-recurrence proves on both).
export type Seed = { readonly role: string; readonly argv: readonly string[] };
export function seeds(journey: Journey): Seed[] {
  const rule = JSON.stringify({
    dtstart: { kind: "date", date: seriesStart },
    rrule: weeklyRule,
    exdate: [],
  });
  switch (journey) {
    case "search":
    case "complete":
      return [{ role: "fixture", argv: ["add", fixtureTitle] }];
    case "conflict":
      return [{ role: "conflict", argv: ["add", conflictTitle] }];
    // Three Tasks at Version 1; the last is the one the journey opens (the supervisor's seed id).
    case "dependency":
      return [
        { role: "blocker", argv: ["add", blockerTitle] },
        { role: "other", argv: ["add", otherTitle] },
        { role: "dependent", argv: ["add", dependentTitle] },
      ];
    case "conflict-series":
      return [
        {
          role: "series",
          argv: ["add", seriesConflictTitle, "--scheduled", seriesStart],
        },
        {
          role: "series",
          argv: [
            "edit",
            "{id}",
            "--expected-version",
            "1",
            "--recurrence",
            JSON.stringify({
              dtstart: { kind: "date", date: seriesStart },
              rrule: weeklyRule,
              exdate: [],
            }),
          ],
        },
      ];
    case "series-create":
      return [
        {
          role: "original",
          argv: [
            "add",
            "Parity create",
            "--priority",
            "P2",
            "--scheduled",
            seriesStart,
          ],
        },
      ];
    case "series-save":
    case "series-skip":
      return [
        {
          role: "series",
          argv: [
            "add",
            sessionLabels.title(journey),
            "--scheduled",
            seriesStart,
          ],
        },
        {
          role: "series",
          argv: [
            "edit",
            "{id}",
            "--expected-version",
            "1",
            "--recurrence",
            rule,
          ],
        },
      ];
  }
}
