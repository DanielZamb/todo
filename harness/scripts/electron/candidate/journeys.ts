import type { ScenarioStep } from "../../../src/index.ts";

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

export const sessionLabels = {
  title: (journey: Journey) =>
    ({
      "series-create": "Parity create",
      "series-save": "Parity save",
      "series-skip": "Parity skip",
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
  journey: Exclude<Journey, "search" | "complete">,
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
