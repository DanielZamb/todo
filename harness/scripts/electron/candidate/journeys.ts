import type { ScenarioStep } from "../../../src/index.ts";
import {
  blockedBlockerTitle,
  blockedDependentTitle,
  blockerTitle,
  cancelledTitle,
  conflictMine,
  conflictTheirs,
  conflictTitle,
  dependentTitle,
  fenceAlphaTitle,
  fenceBetaTitle,
  fixtureTitle,
  otherTitle,
  passphrase,
  rowName,
  type Seed,
  type Segment,
  type Side,
  searchSiblingTitle,
  seriesConflictTheirs,
  seriesConflictTitle,
  seriesInitialDependencyTitle,
  seriesMonthlyDateTitle,
  seriesMonthlyPositionTitle,
  seriesStart,
  seriesStartDateTitle,
  step,
} from "./journey-primitives.ts";
import {
  blockedCompleteSegments,
  reopenCancelledSegments,
  rowCompleteSteps,
  type SeriesControlJourney,
  searchEscapeSegments,
  searchFenceSegments,
  searchSegments,
  seriesControlSteps,
  seriesRuleSeed,
} from "./m78-journeys.ts";

export * from "./journey-primitives.ts";
export {
  blockedCompleteSegments,
  reopenCancelledSegments,
  rowCompleteSteps,
  type SeriesControlJourney,
  searchEscapeSegments,
  searchFenceSegments,
  searchSegments,
  seriesControlSteps,
} from "./m78-journeys.ts";

export const journeys = [
  "search",
  "search-escape",
  "search-fence",
  "complete",
  "blocked-complete",
  "reopen-cancelled",
  "series-create",
  "series-save",
  "series-skip",
  "series-monthly-date",
  "series-monthly-position",
  "series-start-date",
  "series-initial-dependency",
  "conflict",
  "conflict-series",
  "dependency",
] as const;
export type Journey = (typeof journeys)[number];

export const sessionLabels = {
  title: (journey: Journey) =>
    ({
      "search-escape": fixtureTitle,
      "search-fence": fenceAlphaTitle,
      "blocked-complete": blockedDependentTitle,
      "reopen-cancelled": cancelledTitle,
      "series-create": "Parity create",
      "series-save": "Parity save",
      "series-skip": "Parity skip",
      "series-monthly-date": seriesMonthlyDateTitle,
      "series-monthly-position": seriesMonthlyPositionTitle,
      "series-start-date": seriesStartDateTitle,
      "series-initial-dependency": seriesInitialDependencyTitle,
      conflict: conflictTitle,
      "conflict-series": seriesConflictTitle,
      dependency: dependentTitle,
    })[journey as "series-create"] ?? fixtureTitle,
} as const;

/** All Task titles seeded for a journey so candidate 15 row resolution finds every interactive row up front. */
export function expectedTitlesFor(journey: Journey): string[] {
  switch (journey) {
    case "search":
    case "search-escape":
      return [fixtureTitle, searchSiblingTitle];
    case "search-fence":
      return [fenceAlphaTitle, fenceBetaTitle];
    case "blocked-complete":
      return [blockedBlockerTitle, blockedDependentTitle];
    case "reopen-cancelled":
      return [cancelledTitle];
    case "dependency":
      return [blockerTitle, otherTitle, dependentTitle];
    case "series-initial-dependency":
      return [blockedBlockerTitle, seriesInitialDependencyTitle];
    default:
      return [sessionLabels.title(journey)];
  }
}

export const signIn: readonly ScenarioStep[] = [
  step("sign-in-title", "read", "heading", "Sign in to Todo"),
  step("passphrase", "fill", "textbox", "Passphrase", passphrase),
  step("sign-in", "click", "button", "Sign in"),
];

export type SeriesJourney =
  | "series-create"
  | "series-save"
  | "series-skip"
  | "dependency"
  | SeriesControlJourney;

export function seriesSteps(
  side: Side,
  journey: SeriesJourney,
  rows: Readonly<Record<string, string>>,
): ScenarioStep[] {
  if (
    journey === "series-monthly-date" ||
    journey === "series-monthly-position" ||
    journey === "series-start-date" ||
    journey === "series-initial-dependency"
  )
    return seriesControlSteps(side, journey, rows);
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

export const checkboxStep = (id: string, name: string) =>
  step(id, "click", "checkbox", name);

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
        ...(side === "candidate"
          ? [
              noticed("loop-refused", "This Dependency would create a loop."),
              noticed("loop-refused-tail", " Choose another Task."),
            ]
          : [
              noticed(
                "loop-refused",
                "This Dependency would create a loop. Choose another Task.",
              ),
            ]),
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

/** Complete and Reopen list row controls (`Complete <title>` / `Reopen <title>`) shared by both builds. */
export function completeSteps(
  _rows: Readonly<Record<string, string>>,
  _side: Side,
): ScenarioStep[] {
  return rowCompleteSteps();
}

export type SegmentedJourney =
  | "search"
  | "search-escape"
  | "search-fence"
  | "blocked-complete"
  | "reopen-cancelled"
  | "conflict"
  | "conflict-series"
  | "dependency";

export function isSegmentedJourney(
  journey: Journey,
): journey is SegmentedJourney {
  return (
    journey === "search" ||
    journey === "search-escape" ||
    journey === "search-fence" ||
    journey === "blocked-complete" ||
    journey === "reopen-cancelled" ||
    journey === "conflict" ||
    journey === "conflict-series" ||
    journey === "dependency"
  );
}

export function segmentsFor(
  journey: SegmentedJourney,
  side: Side,
  rows: Readonly<Record<string, string>>,
): Segment[] {
  switch (journey) {
    case "search":
      return searchSegments(side, rows);
    case "search-escape":
      return searchEscapeSegments(side, rows);
    case "search-fence":
      return searchFenceSegments(side, rows);
    case "blocked-complete":
      return blockedCompleteSegments(side);
    case "reopen-cancelled":
      return reopenCancelledSegments(side, rows);
    case "conflict":
      return conflictSegments(side, rows);
    case "conflict-series":
      return seriesConflictSegments(side, rows);
    case "dependency":
      return dependencySegments(side, rows);
  }
}

export function seeds(journey: Journey): Seed[] {
  switch (journey) {
    case "complete":
      return [{ role: "fixture", argv: ["add", fixtureTitle] }];
    case "search":
    case "search-escape":
      return [
        { role: "fixture", argv: ["add", fixtureTitle] },
        { role: "sibling", argv: ["add", searchSiblingTitle] },
      ];
    case "search-fence":
      return [
        { role: "alpha", argv: ["add", fenceAlphaTitle] },
        { role: "beta", argv: ["add", fenceBetaTitle] },
      ];
    case "blocked-complete":
      return [
        {
          role: "blocker",
          argv: ["add", blockedBlockerTitle, "--priority", "P1"],
        },
        {
          role: "dependent",
          argv: [
            "add",
            blockedDependentTitle,
            "--priority",
            "P2",
            "--depends-on",
            "{blocker}",
          ],
        },
      ];
    case "reopen-cancelled":
      return [
        { role: "cancelled", argv: ["add", cancelledTitle] },
        {
          role: "cancelled",
          argv: ["cancel", "{id}", "--expected-version", "1"],
        },
      ];
    case "conflict":
      return [{ role: "conflict", argv: ["add", conflictTitle] }];
    case "dependency":
      return [
        { role: "blocker", argv: ["add", blockerTitle] },
        { role: "other", argv: ["add", otherTitle] },
        { role: "dependent", argv: ["add", dependentTitle] },
      ];
    case "conflict-series":
      return seriesRuleSeed(seriesConflictTitle);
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
    case "series-initial-dependency":
      return [
        {
          role: "blocker",
          argv: ["add", blockedBlockerTitle, "--priority", "P1"],
        },
        {
          role: "original",
          argv: [
            "add",
            seriesInitialDependencyTitle,
            "--priority",
            "P2",
            "--scheduled",
            seriesStart,
          ],
        },
      ];
    case "series-save":
    case "series-skip":
      return seriesRuleSeed(sessionLabels.title(journey));
    case "series-monthly-date":
      return seriesRuleSeed(seriesMonthlyDateTitle);
    case "series-monthly-position":
      return seriesRuleSeed(seriesMonthlyPositionTitle);
    case "series-start-date":
      return seriesRuleSeed(seriesStartDateTitle);
  }
}
