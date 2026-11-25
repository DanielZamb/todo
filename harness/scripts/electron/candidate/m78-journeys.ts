import type { ScenarioStep } from "../../../src/index.ts";
import {
  blockedBlockerTitle,
  blockedDependentTitle,
  cancelledTitle,
  committed,
  fenceAlphaTitle,
  fenceBetaTitle,
  fixtureTitle,
  pressStep,
  rowName,
  type Seed,
  type Segment,
  type Side,
  searchSiblingTitle,
  selectStep,
  seriesInitialDependencyTitle,
  seriesMonthlyDateTitle,
  seriesMonthlyPositionTitle,
  seriesStart,
  seriesStartDateTitle,
  step,
  weeklyRule,
} from "./journey-primitives.ts";

const readValueStep = (
  id: string,
  role: string,
  name: string,
  value: string,
): ScenarioStep =>
  ({
    id,
    surface: "electron",
    input: { kind: "read", role, name },
    expect: [
      { path: "/kind", value: "read" },
      { path: "/value", value },
    ],
  }) as unknown as ScenarioStep;

export function seriesRuleSeed(title: string, role = "series"): Seed[] {
  const rule = JSON.stringify({
    dtstart: { kind: "date", date: seriesStart },
    rrule: weeklyRule,
    exdate: [],
  });
  return [
    { role, argv: ["add", title, "--scheduled", seriesStart] },
    {
      role,
      argv: ["edit", "{id}", "--expected-version", "1", "--recurrence", rule],
    },
  ];
}

// Check #1: Search filters rows and Clear search restores ordinary Task rows.
// Candidate 15 only renders Clear search inside `<Empty>` on 0 matches; rewrite uses a selective match (`Inspect the scratch`) to avoid duplicate Clear search controls.
export function searchSegments(
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  const matched = rowName(side, fixtureTitle, rows);
  const ordinary = rowName(side, searchSiblingTitle, rows);
  const query =
    side === "candidate" ? "fixture-no-match-74" : "Inspect the scratch";
  return [
    {
      steps: [
        step("see-fixture", "read", "button", matched),
        step("see-sibling", "read", "button", ordinary),
        step("enter-query", "fill", "textbox", "Search tasks", query),
        readValueStep("observe-query", "textbox", "Search tasks", query),
        ...(side === "candidate"
          ? [step("hide-match", "absent", "button", matched)]
          : [step("keep-match", "read", "button", matched)]),
        step("hide-sibling", "absent", "button", ordinary),
        step("clear-query", "click", "button", "Clear search"),
        readValueStep("observe-reset", "textbox", "Search tasks", ""),
        step("clear-is-gone", "absent", "button", "Clear search"),
        step("restore-fixture", "read", "button", matched),
        step("restore-sibling", "read", "button", ordinary),
      ],
    },
  ];
}

// Check #2: Pressing Escape inside Search tasks clears the query and restores ordinary rows.
export function searchEscapeSegments(
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  const matched = rowName(side, fixtureTitle, rows);
  const ordinary = rowName(side, searchSiblingTitle, rows);
  return [
    {
      steps: [
        step("see-fixture", "read", "button", matched),
        step("see-sibling", "read", "button", ordinary),
        step(
          "enter-query",
          "fill",
          "textbox",
          "Search tasks",
          "Inspect the scratch",
        ),
        readValueStep(
          "observe-query",
          "textbox",
          "Search tasks",
          "Inspect the scratch",
        ),
        step("hide-sibling", "absent", "button", ordinary),
        pressStep("escape-search", "Escape", "textbox", "Search tasks"),
        readValueStep("observe-reset", "textbox", "Search tasks", ""),
        step("clear-is-gone", "absent", "button", "Clear search"),
        step("restore-fixture", "read", "button", matched),
        step("restore-sibling", "read", "button", ordinary),
      ],
    },
  ];
}

// Check #3: Obsolete in-flight search work cannot overwrite a newer query or cleared view.
export function searchFenceSegments(
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  const alpha = rowName(side, fenceAlphaTitle, rows);
  const beta = rowName(side, fenceBetaTitle, rows);
  return [
    {
      steps: [
        step("see-alpha", "read", "button", alpha),
        step("see-beta", "read", "button", beta),
      ],
    },
    {
      searchFence: {
        staleQuery: "Alpha fence",
        nextQuery: "Beta ordinary",
        settleMs: 500,
      },
    },
    {
      steps: [
        readValueStep(
          "observe-beta-query",
          "textbox",
          "Search tasks",
          "Beta ordinary",
        ),
        step("show-beta", "read", "button", beta),
        step("hide-alpha", "absent", "button", alpha),
      ],
    },
    {
      searchFence: {
        staleQuery: "Alpha fence",
        nextQuery: "",
        settleMs: 500,
      },
    },
    {
      steps: [
        readValueStep("observe-cleared", "textbox", "Search tasks", ""),
        step("clear-is-gone", "absent", "button", "Clear search"),
        step("restore-alpha", "read", "button", alpha),
        step("restore-beta", "read", "button", beta),
      ],
    },
  ];
}

// Check #4: List row Complete and Reopen controls on both builds (`Complete <title>` / `Reopen <title>`).
export function rowCompleteSteps(): ScenarioStep[] {
  return [
    step("observe-initial", "read", "button", `Complete ${fixtureTitle}`),
    step("complete-task", "click", "button", `Complete ${fixtureTitle}`),
    step("observe-done", "read", "button", `Reopen ${fixtureTitle}`),
    step("reopen-task", "click", "button", `Reopen ${fixtureTitle}`),
    step("observe-open", "read", "button", `Complete ${fixtureTitle}`),
  ];
}

// Check #5: Refusal when completing a Task with an unresolved blocker, then unblocking and grouping updates.
export function blockedCompleteSegments(side: Side): Segment[] {
  const groupName = (priority: "P1" | "P2") =>
    side === "rewrite" ? { name: priority } : {};
  const blockedFlag = (blocked: boolean) =>
    side === "rewrite" ? { blocked } : {};
  return [
    {
      groupCheck: [
        {
          ...groupName("P1"),
          title: blockedBlockerTitle,
          closed: false,
        },
        {
          ...groupName("P2"),
          ...blockedFlag(true),
          title: blockedDependentTitle,
          closed: false,
        },
      ],
    },
    {
      steps: [
        step(
          "see-dependent-complete",
          "read",
          "button",
          `Complete ${blockedDependentTitle}`,
        ),
        step(
          "try-complete-blocked",
          "click",
          "button",
          `Complete ${blockedDependentTitle}`,
        ),
      ],
    },
    { alertCheck: { contains: "Finish or cancel these Dependencies" } },
    {
      steps: [
        step(
          "dependent-stays-open",
          "read",
          "button",
          `Complete ${blockedDependentTitle}`,
        ),
        step(
          "complete-blocker",
          "click",
          "button",
          `Complete ${blockedBlockerTitle}`,
        ),
        step("blocker-done", "read", "button", `Reopen ${blockedBlockerTitle}`),
      ],
    },
    {
      groupCheck: [
        {
          ...groupName("P1"),
          title: blockedBlockerTitle,
          closed: true,
        },
        {
          ...groupName("P2"),
          ...blockedFlag(false),
          title: blockedDependentTitle,
          closed: false,
        },
      ],
    },
    {
      steps: [
        step(
          "complete-dependent",
          "click",
          "button",
          `Complete ${blockedDependentTitle}`,
        ),
        step(
          "dependent-done",
          "read",
          "button",
          `Reopen ${blockedDependentTitle}`,
        ),
      ],
    },
    {
      groupCheck: [
        {
          ...groupName("P1"),
          title: blockedBlockerTitle,
          closed: true,
        },
        {
          ...groupName("P2"),
          ...blockedFlag(false),
          title: blockedDependentTitle,
          closed: true,
        },
      ],
    },
  ];
}

// Check #6: Reopen a cancelled Task through the editor Task actions menu on both builds.
export function reopenCancelledSegments(
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  return [
    {
      steps: [
        step(
          "open-cancelled",
          "click",
          "button",
          rowName(side, cancelledTitle, rows),
        ),
        ...(side === "rewrite"
          ? [committed("observe-cancelled-v2", "cancelled · Version 2")]
          : []),
        step("open-reopen-menu", "click", "button", "Task actions"),
        step("observe-reopen", "read", "menuitem", "Reopen task"),
        step("reopen-task", "click", "menuitem", "Reopen task"),
        ...(side === "rewrite"
          ? [committed("observe-open-v3", "open · Version 3")]
          : []),
        step("open-confirm-menu", "click", "button", "Task actions"),
        side === "candidate"
          ? step("observe-open", "absent", "menuitem", "Reopen task")
          : step("observe-open", "read", "menuitem", "Complete task"),
      ],
    },
  ];
}

export type SeriesControlJourney =
  | "series-monthly-date"
  | "series-monthly-position"
  | "series-start-date"
  | "series-initial-dependency";

// M5-7 Series Driver rows 1–6 (`select`, `spinbutton`, `gridcell`, and `Depends on -> Add...`).
export function seriesControlSteps(
  side: Side,
  journey: SeriesControlJourney,
  rows: Readonly<Record<string, string>>,
): ScenarioStep[] {
  if (journey === "series-initial-dependency") {
    if (side === "candidate")
      throw new Error(
        "The Series initial dependency journey has no candidate 15 arm",
      );
    return [
      step(
        "open-task",
        "click",
        "button",
        rowName(side, seriesInitialDependencyTitle, rows),
      ),
      step("open-recurrence", "click", "button", "Recurrence"),
      step("create-dialog", "read", "dialog", "Create Series"),
      step("open-depends", "click", "button", "Add initial dependency"),
      step("toggle-blocker", "click", "button", blockedBlockerTitle),
      step("create-series", "click", "button", "Create Series"),
      step("dialog-closed", "absent", "dialog", "Create Series"),
    ];
  }

  const title =
    journey === "series-monthly-date"
      ? seriesMonthlyDateTitle
      : journey === "series-monthly-position"
        ? seriesMonthlyPositionTitle
        : seriesStartDateTitle;
  const open = [
    step("open-task", "click", "button", rowName(side, title, rows)),
    step("open-recurrence", "click", "button", "Recurrence"),
    step("series-dialog", "read", "dialog", "Series recurrence"),
  ];
  const close = [
    step("save-series", "click", "button", "Save Series"),
    step("dialog-closed", "absent", "dialog", "Series recurrence"),
  ];

  if (journey === "series-monthly-date") {
    return [
      ...open,
      side === "candidate"
        ? selectStep(
            "preset-monthly-date",
            "combobox",
            "Repeat",
            "Monthly by date",
          )
        : step("preset-monthly-date", "click", "radio", "Monthly by date"),
      step("fill-day-of-month", "fill", "spinbutton", "Day of month", "15"),
      readValueStep("read-day-of-month", "spinbutton", "Day of month", "15"),
      ...close,
    ];
  }

  if (journey === "series-monthly-position") {
    return [
      ...open,
      side === "candidate"
        ? selectStep(
            "preset-monthly-position",
            "combobox",
            "Repeat",
            "Monthly by position",
          )
        : step(
            "preset-monthly-position",
            "click",
            "radio",
            "Monthly by position",
          ),
      selectStep("select-position", "combobox", "Position in month", "2"),
      selectStep("select-weekday", "combobox", "Day of week", "WE"),
      ...close,
    ];
  }

  return [
    ...open,
    ...(side === "candidate"
      ? [
          step("open-start-date", "click", "button", "Start date"),
          step("pick-day", "click", "button", "14"),
        ]
      : [
          step("open-start-date", "click", "button", "Series start"),
          step("pick-day", "click", "gridcell", "Monday, December 14, 2026"),
          step("close-start-date", "click", "button", "Series start"),
        ]),
    ...close,
  ];
}
