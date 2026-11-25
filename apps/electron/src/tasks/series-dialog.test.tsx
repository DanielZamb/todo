import { expect, it } from "@effect/vitest";
import { ruleDraft } from "@todo/client-core";
import type { SeriesRule } from "@todo/contract";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskCall } from "./commands.ts";
import { mergeChoices, valuesOf } from "./conflict-merge.ts";
import { conflictRows } from "./conflict-view-model.ts";
import { seriesController } from "./series-controller.ts";
import {
  SeriesDialogBody,
  type SeriesDialogProps,
  SeriesFooter,
} from "./series-dialog.tsx";
import {
  frozenRule,
  seriesControls,
  seriesSides,
} from "./series-dialog-state.ts";
import {
  effectiveSeriesConflict,
  pendingActionOnTransition,
} from "./series-recurrence.tsx";
import { route } from "./task-call-route.ts";
import { TaskEditorMenu } from "./task-editor-menu.tsx";
import { draftValues } from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const bogota = (utc: string) =>
  ({ kind: "instant", utc, time_zone: "America/Bogota" }) as const;
const stored = (rrule: string, exdate: readonly unknown[] = []) =>
  ({
    id: "series-1",
    recurrence: { dtstart: bogota("2026-11-18T15:00:00Z"), rrule, exdate },
  }) as unknown as SeriesRule;
const base: SeriesDialogProps = {
  stored: undefined,
  start: bogota("2026-11-18T15:00:00Z") as never,
  today: "2026-11-22",
  locked: false,
  busy: false,
  compact: false,
  names: { projects: [], tags: [] },
  resolving: false,
  onResolving: () => {},
  onCreate: () => {},
  onSave: () => {},
  onSkip: () => {},
  onResolve: () => {},
  finalFocus: () => null,
};
const render = (props: Partial<SeriesDialogProps>) =>
  renderToStaticMarkup(
    <Dialog open>
      <SeriesDialogBody {...base} {...props} />
    </Dialog>,
  );

const text = (html: string) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const button = (html: string, name: string) =>
  [...html.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)]
    .map(([markup]) => markup)
    .find((markup) => text(markup) === name);

it("draws Create Series as the locked design: five cards, a start, the rhythm and the rule", () => {
  const html = render({});
  expect(html).toContain(">Create Series</h2>");
  expect(html).toContain(
    "Create a new Series using these task details. The current task stays in this Profile.",
  );
  expect(
    [...html.matchAll(/class="preset-name">([^<]+)</g)].map(([, name]) => name),
  ).toEqual([
    "Daily",
    "Weekdays",
    "Weekly on chosen days",
    "Monthly by date",
    "Monthly by position",
  ]);
  expect(html.match(/role="radio"[^>]*aria-checked="true"/g)).toHaveLength(1);
  expect(html).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>).)*Daily/s);
  expect(text(html)).toContain("Starts");
  expect(button(html, "November 18 at 10:00 AM")).toContain(
    'aria-label="Series start"',
  );
  expect(text(html)).toContain("Every day, weekends included.");
  expect(text(html)).toContain("In 12 weeks 82");
  expect(text(html)).toContain("A week 7");
  expect(
    [
      ...html.matchAll(
        /<li[^>]*>(?:<span>)?([A-Z][a-z]{2}, [A-Z][a-z]{2} \d+)/g,
      ),
    ].map(([, label]) => label),
  ).toEqual([
    "Wed, Nov 18",
    "Thu, Nov 19",
    "Fri, Nov 20",
    "Sat, Nov 21",
    "Sun, Nov 22",
  ]);
  expect(text(html)).toContain("RFC 5545 FREQ=DAILY");
  expect(html).not.toContain("Skip Occurrence");
  expect(button(html, "Create Series")).not.toContain("aria-disabled");
});

it("draws the parts the pixel comparison with the originals measures: c16's backdrop, the CalendarDays glyph and a chevron in each select", () => {
  const create = render({});
  expect(create).toMatch(/class="[^"]*series-backdrop[^"]*"/);
  expect(button(create, "November 18 at 10:00 AM")).toMatch(
    /<svg[^>]*>.*M8 14h\.01/s,
  );
  const position = render({ stored: stored("FREQ=MONTHLY;BYDAY=-1FR") });
  expect(
    position.match(
      /<span class="series-select"><select[\s\S]*?<\/select><svg/g,
    ),
  ).toHaveLength(2);
});

it("draws Starts trigger, collapsed Exclusions, and Depends on (Create only) without resting Time zone", () => {
  const html = render({
    candidates: [{ id: "task-2" as never, title: "Follow up", status: "open" }],
  });
  expect(html).toContain('aria-label="Series start"');
  expect(text(html)).not.toContain("Time zone");
  expect(text(html)).toContain("Exclusions");
  expect(html).toMatch(
    /<button[^>]*class="series-exclusions-trigger"[^>]*aria-expanded="false"/,
  );
  expect(html).not.toContain('type="date"');
  expect(text(html)).toContain("Depends on");
  const add = button(html, "Add…") ?? "";
  expect(add).toContain('aria-label="Add initial dependency"');
  expect(add).not.toContain("disabled");
  expect(text(render({ stored: stored("FREQ=DAILY") }))).not.toContain(
    "Depends on",
  );
  expect(text(render({ mode: "attach", onAttach: () => {} }))).not.toContain(
    "Depends on",
  );
});

it("opens a stored weekly rule on its pattern, its days, its rhythm and Skip Occurrence", () => {
  const html = render({ stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR") });
  expect(html).toContain(">Series recurrence</h2>");
  expect(html).toContain(
    "Changes apply to this Occurrence and future Occurrences.",
  );
  expect(html).toMatch(
    /aria-checked="true"[^>]*>(?:(?!<\/button>).)*Weekly on chosen days/s,
  );
  expect(
    [...html.matchAll(/aria-label="(Mon|Tue|Wed|Thu|Fri|Sat|Sun)"[^>]*>/g)].map(
      ([markup, day]) => [day, markup.includes('aria-pressed="true"')],
    ),
  ).toEqual([
    ["Mon", true],
    ["Tue", false],
    ["Wed", true],
    ["Thu", false],
    ["Fri", true],
    ["Sat", false],
    ["Sun", false],
  ]);
  expect(text(html)).toContain("3 days a week, 4 free.");
  expect(text(html)).toContain("In 12 weeks 35");
  expect(text(html)).toContain("RFC 5545 FREQ=WEEKLY;BYDAY=MO,WE,FR");
  expect(button(html, "Skip Occurrence")).not.toContain("aria-disabled");
  expect(button(html, "Save Series")).toBeDefined();
  expect(button(html, "Create Series")).toBeUndefined();
});

it("draws a monthly date with its day, skipped months counted and in warning", () => {
  const html = render({ stored: stored("FREQ=MONTHLY;BYMONTHDAY=31") });
  expect(html).toMatch(/<input[^>]*type="number"[^>]*value="31"/);
  expect(text(html)).toContain(
    "The 31st of each month, when the month has one.",
  );
  expect(text(html)).toContain("In 12 months 7");
  expect(html).toContain('data-tone="warn"');
  expect(text(html)).toContain("Months skipped 5");
  expect(html.match(/<li data-skipped="true"/g)).toHaveLength(5);
});

it("draws a monthly position with its two selects", () => {
  const html = render({ stored: stored("FREQ=MONTHLY;BYDAY=-1FR") });
  expect(html).toMatch(
    /aria-label="Position in month"[\s\S]*?<option value="-1" selected="">Last</,
  );
  expect(html).toMatch(
    /aria-label="Day of week"[\s\S]*?<option value="FR" selected="">Fri</,
  );
  expect(text(html)).toContain("The last Fri of each month. The date moves.");
  expect(text(html)).toContain("In 12 months 12");
});

it("keeps a custom rule as it is: read only, with its note, Save off and Skip on", () => {
  const html = render({ stored: stored("FREQ=DAILY;COUNT=3") });
  expect(
    [...html.matchAll(/class="preset-name">([^<]+)</g)].map(([, name]) => name),
  ).toEqual([
    "Daily",
    "Weekdays",
    "Weekly on chosen days",
    "Monthly by date",
    "Monthly by position",
    "Custom rule",
  ]);
  expect(html).toMatch(
    /aria-checked="true"[^>]*>(?:(?!<\/button>).)*Custom rule/s,
  );
  expect(html.match(/role="radio"[^>]*disabled/g)?.length).toBe(6);
  expect(text(html)).toContain("RFC 5545 · Read only FREQ=DAILY;COUNT=3");
  expect(text(html)).toContain(
    "This custom rule is preserved. Preset editing is unavailable.",
  );
  expect(text(html)).toContain("A custom rule, shown as it falls.");
  expect(button(html, "Save Series")).toContain('aria-disabled="true"');
  expect(button(html, "Skip Occurrence")).not.toContain("aria-disabled");
  expect(button(html, "Series start") ?? html).toContain("disabled");
  expect(html).not.toContain("Detach");
});

it("shows the exclusions of a stored rule", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR", [
      bogota("2026-11-20T15:00:00Z"),
    ]),
  });
  expect(text(html)).toContain("Excluded: November 20 at 10:00 AM");
  expect(text(html)).toContain("In 12 weeks 34");
});

it("locks every control while a write is pending, and says so", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    locked: true,
    busy: true,
  });
  expect(html).toContain('<p role="status">Pending…</p>');
  expect(button(html, "Save Series")).toContain('aria-disabled="true"');
  expect(button(html, "Skip Occurrence")).toContain('aria-disabled="true"');
  expect(html.match(/role="radio"[^>]*disabled/g)?.length).toBe(5);
  expect(
    html.match(/aria-label="(Mon|Tue|Wed|Thu|Fri|Sat|Sun)"[^>]*disabled/g),
  ).toHaveLength(7);
});

it("keeps the dialog and its draft in view when a write is refused, with the reason", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    alert:
      "This Task changed. Review the latest accepted Version before retrying.",
  });
  expect(html).toContain(
    '<p class="series-alert" role="alert">This Task changed. Review the latest accepted Version before retrying.</p>',
  );
  expect(button(html, "Save Series")).not.toContain("aria-disabled");
  expect(html).not.toContain("Pending…");
});

it("starts Create Series from the Task's start and writes nothing for an offline editor", () => {
  const html = render({
    locked: true,
    start: { kind: "date", date: "2026-12-01" } as never,
  });
  expect(button(html, "December 1")).toBeDefined();
  expect(button(html, "Create Series")).toContain('aria-disabled="true"');
});

// The footer's buttons are read off the element the component returns: a press
// on one that is not available is refused, and only an available one acts.
function footerPresses(
  controls: Parameters<typeof SeriesFooter>[0]["controls"],
  stored: boolean,
  conflict?: Parameters<typeof SeriesFooter>[0]["conflict"],
) {
  const calls: string[] = [];
  const recurrence = { rrule: "FREQ=DAILY" } as never;
  const footer = SeriesFooter({
    controls,
    recurrence,
    stored,
    conflict,
    onCreate: () => calls.push("create"),
    onSave: () => calls.push("save"),
    onSkip: () => calls.push("skip"),
    onReview: () => calls.push("review"),
  });
  const buttons = (footer.props as { children: readonly unknown[] }).children
    .flat()
    .filter(Boolean) as {
    props: { children: string; onClick: (event: unknown) => void };
  }[];
  const refused: string[] = [];
  const event = {
    preventDefault: () => refused.push("prevented"),
    nativeEvent: new Event("click"),
  };
  for (const { props } of buttons) props.onClick(event);
  return {
    names: buttons.map(({ props }) => props.children),
    calls,
    prevented: refused.length,
  };
}

it("refuses a press on Skip, Create or Save when it is not available, and acts when it is", () => {
  const open = seriesControls({
    stored: true,
    custom: false,
    valid: true,
    locked: false,
  });
  expect(footerPresses(open, true)).toEqual({
    names: ["Skip Occurrence", "Save Series"],
    calls: ["skip", "save"],
    prevented: 2,
  });
  expect(
    footerPresses(
      seriesControls({
        stored: false,
        custom: false,
        valid: true,
        locked: false,
      }),
      false,
    ),
  ).toEqual({
    names: ["Create Series"],
    calls: ["create"],
    prevented: 1,
  });
  const locked = seriesControls({
    stored: true,
    custom: false,
    valid: true,
    locked: true,
  });
  expect(footerPresses(locked, true)).toEqual({
    names: ["Skip Occurrence", "Save Series"],
    calls: [],
    prevented: 2,
  });
  const custom = seriesControls({
    stored: true,
    custom: true,
    valid: true,
    locked: false,
  });
  expect(footerPresses(custom, true).calls).toEqual(["skip"]);
  const invalid = seriesControls({
    stored: true,
    custom: false,
    valid: false,
    locked: false,
  });
  expect(footerPresses(invalid, true).calls).toEqual(["skip"]);
});

// A refusal named Version 9: the draft started from Version 3 and changed the title.
const opened = fixtureTask({ version: 3 as never });
const latest = fixtureTask({
  version: 9 as never,
  title: "Review the release metrics",
});
const standing = (action: "save" | "skip" = "save") => ({
  latest,
  base: opened,
  values: { ...draftValues(opened), title: "Reviewed metrics" },
  newer: false,
  action,
});

it("on a conflict keeps the draft and the controls, and offers Review conflict at the top of the one scroll region", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    alert:
      "The Task Version is stale. Review the current Task before making another edit.",
    conflict: standing(),
  });
  expect(button(html, "Review conflict")).toBeDefined();
  // The note is the copy the L3 set: the Version from the data, nothing sent, the next step.
  expect(html).toMatch(
    /id="series-conflict-reason"[^>]*>Version 9 was accepted since you opened this Task\. Your changes are kept and not sent\. Review the conflict to choose what to keep\.</,
  );
  expect(html).not.toContain("is stale");
  for (const gone of ["Start from Version", "Conflict comparison"])
    expect(html).not.toContain(gone);
  // The draft is still the draft: the weekly cards and days stand as they were.
  expect(html.match(/role="radio"[^>]*aria-checked="true"/g)).toHaveLength(1);
});

it("keeps one scroll region for the whole body and the footer pinned under it: the note, the columns, then the footer outside the scroll", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    conflict: standing(),
  });
  const order = [
    "</header>",
    'class="series-scroll"',
    'class="series-conflict-block"',
    "Review conflict",
    'class="series-body"',
    'class="series-controls"',
    'class="series-side"',
    'class="series-footer"',
  ].map((marker) => html.indexOf(marker));
  expect(order.every((index) => index >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  // The footer is a sibling of the scroll region, not inside it: every element opened from the scroll
  // region to the footer is closed again before the footer opens.
  const scroll = html.slice(
    html.indexOf('<div class="series-scroll"'),
    html.indexOf('<footer class="series-footer"'),
  );
  expect(scroll.match(/<div/g)?.length).toBe(scroll.match(/<\/div>/g)?.length);
  expect(
    html.slice(html.indexOf('<footer class="series-footer"')),
  ).not.toContain("Review conflict");
});

it("dims Save Series and Skip Occurrence while a conflict stands, and not otherwise", () => {
  const footer = (conflict?: ReturnType<typeof standing>) =>
    renderToStaticMarkup(
      <SeriesFooter
        controls={seriesControls({
          stored: true,
          custom: false,
          valid: true,
          locked: false,
          conflict: conflict !== undefined,
        })}
        recurrence={{} as never}
        stored
        conflict={conflict}
        onCreate={() => {}}
        onSave={() => {}}
        onSkip={() => {}}
        onReview={() => {}}
      />,
    );
  const held = footer(standing());
  expect(button(held, "Save Series")).toContain('aria-disabled="true"');
  expect(button(held, "Skip Occurrence")).toContain('aria-disabled="true"');
  const free = footer();
  expect(button(free, "Save Series")).not.toContain("aria-disabled");
  expect(button(free, "Skip Occurrence")).not.toContain("aria-disabled");
});

it("a standing conflict leaves Save Series and Skip Occurrence pressable: a press reviews and sends nothing", () => {
  const controls = seriesControls({
    stored: true,
    custom: false,
    valid: true,
    locked: false,
  });
  expect(footerPresses(controls, true, standing())).toEqual({
    names: ["Skip Occurrence", "Save Series"],
    calls: ["review", "review"],
    prevented: 2,
  });
  // Without a conflict the same presses write.
  expect(footerPresses(controls, true).calls).toEqual(["skip", "save"]);
  // A locked editor refuses both, conflict or not.
  const locked = seriesControls({
    stored: true,
    custom: false,
    valid: true,
    locked: true,
  });
  expect(footerPresses(locked, true, standing()).calls).toEqual([]);
});

it("Review conflict puts the Conflict resolution view in the dialog in place of the controls, with the dialog's own title above it", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    conflict: standing(),
    resolving: true,
  });
  expect(html).toContain(">Series recurrence</h2>");
  expect(html).toMatch(
    /<div class="conflict-view" data-layout="wide" data-host="dialog" aria-labelledby=/,
  );
  expect(html).not.toContain("<main");
  expect(html).not.toContain('class="series-controls"');
  expect(html).not.toContain('class="series-footer"');
  expect(text(html)).toContain(
    "Version 3 You started here Version 9 Saved elsewhere Your edits Not saved yet",
  );
  expect(text(html)).toContain("Title Both changed");
  expect(button(html, "Back to the Series")).toBeDefined();
  expect(button(html, "Save resolution")).toContain('disabled=""');
});

it("a refused Skip Occurrence reviews as a retry: no draft, one action", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    conflict: standing("skip"),
    resolving: true,
  });
  expect(text(html)).toContain(
    "The server rejected this action with conflict. Review the latest accepted Version and retry.",
  );
  expect(button(html, "Retry action")).not.toContain("disabled");
  expect(button(html, "Save resolution")).toBeUndefined();
});

it("without a standing conflict the dialog stays on its controls even if the view was asked for", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    resolving: true,
  });
  expect(html).toContain('class="series-controls"');
  expect(html).not.toContain("conflict-view");
});

const sidesOf = (opened: string, now: string, draft: string | null) =>
  seriesSides({
    conflict: standing(),
    latestRule: stored(now).recurrence,
    openedOn: stored(opened).recurrence,
    recurrence: draft === null ? null : stored(draft).recurrence,
  });

it("takes the rule as a tenth key: the rule the dialog opened on is the base, the stored rule is the latest, the dialog's rule is the draft", () => {
  const rows = (sides: ReturnType<typeof sidesOf>) =>
    conflictRows({
      ...sides,
      context: {
        projects: [],
        tags: [],
        time: () => "a time",
        rule: (value) => `rule ${value.rrule}`,
      },
    }).map(({ key, status, before, mine, latest }) => ({
      key,
      status,
      before,
      mine,
      latest,
    }));
  const ruleRows = (sides: ReturnType<typeof sidesOf>) =>
    rows(sides).filter(({ key }) => key === "rule");
  // Both changed the rule, differently: an overlap with all three words.
  expect(
    ruleRows(
      sidesOf("FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=FR"),
    ),
  ).toEqual([
    {
      key: "rule",
      status: "conflict",
      before: "rule FREQ=DAILY",
      mine: "rule FREQ=WEEKLY;BYDAY=FR",
      latest: "rule FREQ=WEEKLY;BYDAY=MO",
    },
  ]);
  // Only they changed it: it merges, no choice.
  expect(
    ruleRows(sidesOf("FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", "FREQ=DAILY"))[0]
      ?.status,
  ).toBe("theirs");
  // Only the dialog changed it, or both chose the same rule: no overlap.
  expect(
    ruleRows(sidesOf("FREQ=DAILY", "FREQ=DAILY", "FREQ=WEEKLY;BYDAY=FR"))[0]
      ?.status,
  ).toBe("yours");
  expect(
    ruleRows(
      sidesOf("FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=MO"),
    ),
  ).toEqual([]);
  // A rule the dialog cannot write yet is not part of the merge: there is no rule row at all.
  expect(ruleRows(sidesOf("FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", null))).toEqual(
    [],
  );
  expect(
    sidesOf("FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", null).draft,
  ).not.toHaveProperty("rule");
});

it("merges the rule like a field: taking theirs writes the stored rule, taking mine writes the dialog's", () => {
  const sides = sidesOf(
    "FREQ=DAILY",
    "FREQ=WEEKLY;BYDAY=MO",
    "FREQ=WEEKLY;BYDAY=FR",
  );
  expect(
    mergeChoices(sides.draft, sides.base, sides.latest, { rule: "mine" }).rule
      ?.rrule,
  ).toBe("FREQ=WEEKLY;BYDAY=FR");
  expect(
    mergeChoices(sides.draft, sides.base, sides.latest, { rule: "latest" }).rule
      ?.rrule,
  ).toBe("FREQ=WEEKLY;BYDAY=MO");
});

it("says a newer Version arrived and resets nothing: a plain line under the lede, in the view inside the dialog too", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    conflict: { ...standing(), newer: true },
    resolving: true,
  });
  expect(text(html)).toContain(
    "Another client changed this task while you were editing. A newer Version arrived; saving will show it.",
  );
  expect(html).toContain('<p class="conflict-newer" role="status">');
  const quiet = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    conflict: standing(),
    resolving: true,
  });
  expect(quiet).not.toContain("conflict-newer");
});

it("keeps the latest rule the refusal found while a newer Version has only arrived since, and takes the stored rule again on a new refusal", () => {
  const a = stored("FREQ=WEEKLY;BYDAY=MO").recurrence;
  const b = stored("FREQ=WEEKLY;BYDAY=FR").recurrence;
  expect(frozenRule(a, b, true)).toBe(a);
  expect(frozenRule(a, b, false)).toBe(b);
  expect(frozenRule(undefined, b, true)).toBeUndefined();
});

// The reviewer's example: the dialog opened on Version 1 (Mon Wed Fri Sun), added Tue; another client made Version 2 (Mon Wed Sun).
const firstVersion = fixtureTask({ version: 1 as never });
const secondVersion = fixtureTask({
  version: 2 as never,
  title: "Review the release metrics",
});
const fridayLost = "FREQ=WEEKLY;BYDAY=MO,WE,SU";
const startedFrom = "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU";
const tuesdayAdded = "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU";
const parkedRule = {
  draft: {
    rule: ruleDraft(tuesdayAdded),
    start: stored(startedFrom).recurrence.dtstart,
  },
  openedOn: stored(startedFrom).recurrence,
  base: firstVersion,
} as never;
const ruleConflict = {
  latest: secondVersion,
  base: firstVersion,
  values: draftValues(firstVersion),
  newer: false,
  action: "save" as const,
};

it("opens on the draft that was parked with the Task, not on the stored rule", () => {
  const html = render({
    stored: stored(fridayLost),
    parked: parkedRule,
  });
  expect(html).toContain("<code>FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU</code>");
  expect(html).not.toContain("<code>FREQ=WEEKLY;BYDAY=MO,WE,SU</code>");
  // Without one it opens on the stored rule, as it always did.
  expect(render({ stored: stored(fridayLost) })).toContain(
    "<code>FREQ=WEEKLY;BYDAY=MO,WE,SU</code>",
  );
});

it("says the Rule step as the rule to keep, with the base card on the Version the dialog opened on and each side's own days marked", () => {
  const html = render({
    stored: stored(fridayLost),
    parked: parkedRule,
    conflict: ruleConflict,
    resolving: true,
  });
  // S2: the fork reads Version 1 (opened) then Version 2 (latest), never Version 2 twice.
  expect(text(html)).toContain(
    "Version 1 You started here Version 2 Saved elsewhere Your edits Not saved yet",
  );
  // S3: the step is the rule, drawn as the glyph, the days and the RRULE.
  expect(text(html)).toContain("Choose the rule to keep");
  const [, afterMine = ""] = html.split('data-choice="mine"');
  const [mineCard = "", latestCard = ""] = afterMine.split(
    'data-choice="latest"',
  );
  const marks = (card: string) =>
    [...card.matchAll(/<mark>([^<]*)<\/mark>/g)].map(([, mark]) => mark);
  expect(marks(mineCard)).toEqual(["Tue", "Fri", "TU", "FR"]);
  expect(marks(latestCard)).toEqual([]);
  // The whole rule is never one mark.
  expect(html).not.toMatch(/<mark>[^<]*FREQ=WEEKLY/);
  expect(mineCard).toContain('class="preset-glyph" data-preset="weekly"');
});

it("says the count, then Ready to save, in the footer, and puts no stale-Version text in it", () => {
  const html = render({
    stored: stored(fridayLost),
    parked: parkedRule,
    conflict: ruleConflict,
    resolving: true,
    // What the editor's write state would have said before: the refusal's red text.
    alert: undefined,
  });
  const footer = html.slice(html.indexOf('<footer class="conflict-foot"'));
  expect(footer).toContain("1 choice left");
  expect(footer).not.toContain('role="alert"');
  expect(footer).not.toContain("Version is stale");
});

it("offers Repeat this task in attach mode for a single open Task and disables it when completed or cancelled", () => {
  const openHtml = render({
    stored: undefined,
    mode: "attach",
    taskStatus: "open",
    onAttach: () => {},
  });
  expect(openHtml).toContain(">Repeat this task</h2>");
  expect(button(openHtml, "Repeat this task")).not.toContain(
    'aria-disabled="true"',
  );
  expect(text(openHtml)).not.toContain("Depends on");
  expect(openHtml).not.toContain("series-task-recurrence");

  const completedHtml = render({
    stored: undefined,
    mode: "attach",
    taskStatus: "done",
    onAttach: () => {},
  });
  expect(button(completedHtml, "Repeat this task")).toContain(
    'aria-disabled="true"',
  );
  const cancelledHtml = render({
    stored: undefined,
    mode: "attach",
    taskStatus: "cancelled",
    onAttach: () => {},
  });
  expect(button(cancelledHtml, "Repeat this task")).toContain(
    'aria-disabled="true"',
  );
});

it("keeps stored/custom Series dialogs free of Stop repeating/Detach and places Repeat/Stop repeating in TaskEditorMenu", () => {
  const storedHtml = render({
    stored: stored("FREQ=DAILY"),
    taskStatus: "open",
  });
  expect(storedHtml).not.toContain("series-task-recurrence");
  expect(storedHtml).not.toContain("Stop repeating");
  expect(storedHtml).not.toContain("Detach");

  const customHtml = render({
    stored: stored("FREQ=DAILY;BYHOUR=9"),
    taskStatus: "open",
  });
  expect(customHtml).not.toContain("series-task-recurrence");
  expect(customHtml).not.toContain("Stop repeating");
  expect(customHtml).not.toContain("Detach");

  const detachMenuHtml = renderToStaticMarkup(
    <TaskEditorMenu
      task={fixtureTask({})}
      compact={false}
      open
      onOpenChange={() => {}}
      menu={{
        triggerDisabled: false,
        transitionsDisabled: false,
        canDiscard: false,
      }}
      actions={[]}
      onTransition={() => {}}
      recurrence={{ kind: "detach", disabled: false, onSelect: () => {} }}
      copyFeedback={undefined}
      onCopyId={() => {}}
      onDiscard={() => {}}
    />,
  );
  expect(detachMenuHtml).toContain("Stop repeating");
  expect(detachMenuHtml).toContain('data-destructive=""');
  expect(detachMenuHtml).not.toContain("Detach");

  const attachMenuHtml = renderToStaticMarkup(
    <TaskEditorMenu
      task={fixtureTask({})}
      compact={false}
      open
      onOpenChange={() => {}}
      menu={{
        triggerDisabled: false,
        transitionsDisabled: false,
        canDiscard: false,
      }}
      actions={[]}
      onTransition={() => {}}
      recurrence={{ kind: "attach", disabled: false, onSelect: () => {} }}
      copyFeedback={undefined}
      onCopyId={() => {}}
      onDiscard={() => {}}
    />,
  );
  expect(attachMenuHtml).toContain("Repeat this task…");
});

it("renders ConflictResolution for attach and detach conflicts with No rule cleanly", () => {
  const attachConflictHtml = render({
    stored: undefined,
    conflict: {
      latest: secondVersion,
      base: firstVersion,
      values: draftValues(firstVersion),
      newer: false,
      action: "attach",
    },
    resolving: true,
    onAttach: () => {},
  });
  expect(text(attachConflictHtml)).toContain("Resolve task conflict");
  expect(text(attachConflictHtml)).toContain("Rule Only you");
  expect(text(attachConflictHtml)).toContain("Daily (FREQ=DAILY)");
  expect(text(attachConflictHtml)).toContain("Ready to save");

  const detachConflictHtml = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE"),
    parked: {
      draft: {
        rule: ruleDraft("FREQ=DAILY"),
        start: bogota("2026-11-18T15:00:00Z") as never,
      },
      openedOn: stored("FREQ=DAILY").recurrence,
      base: firstVersion,
    },
    conflict: {
      latest: secondVersion,
      base: firstVersion,
      values: draftValues(firstVersion),
      newer: false,
      action: "detach",
    },
    resolving: true,
    onDetach: () => {},
  });
  expect(text(detachConflictHtml)).toContain("Choose the rule to keep");
  expect(text(detachConflictHtml)).toContain("No rule");
  expect(detachConflictHtml.match(/class="rule-card"/g)).toHaveLength(1);
});

it("preserves a Stop repeating pendingAction across close and reopen while a raw save conflict stands", () => {
  const afterLeave = pendingActionOnTransition(
    { taskId: firstVersion.id, action: "detach" },
    true,
  );
  const afterReopen = pendingActionOnTransition(afterLeave, true);
  expect(afterReopen).toEqual({ taskId: firstVersion.id, action: "detach" });
  expect(pendingActionOnTransition(afterReopen, false)).toBeUndefined();

  const rawConflict = {
    latest: secondVersion,
    base: firstVersion,
    values: draftValues(firstVersion),
    newer: false,
    action: "save" as const,
  };
  const preserved = effectiveSeriesConflict({
    conflict: rawConflict,
    opened: firstVersion,
    taskId: firstVersion.id,
    pending: afterReopen,
    hasRule: true,
  });
  expect(preserved?.action).toBe("detach");

  const foreignTask = effectiveSeriesConflict({
    conflict: rawConflict,
    opened: firstVersion,
    taskId: "other-task" as never,
    pending: afterReopen,
    hasRule: true,
  });
  expect(foreignTask?.action).toBe("save");

  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE"),
    parked: {
      draft: {
        rule: ruleDraft("FREQ=DAILY"),
        start: bogota("2026-11-18T15:00:00Z") as never,
      },
      openedOn: stored("FREQ=DAILY").recurrence,
      base: firstVersion,
    },
    conflict: preserved,
    resolving: true,
    onDetach: () => {},
  });
  expect(text(html)).toContain("Choose the rule to keep");
  expect(text(html)).toContain("No rule");
  expect(html.match(/class="rule-card"/g)).toHaveLength(1);

  const writes: TaskCall[] = [];
  const controller = seriesController({
    task: secondVersion,
    draft: undefined,
    rule: undefined,
    values: draftValues(secondVersion),
    conflict: rawConflict,
    compact: false,
    names: { projects: [], tags: [] },
    today: "2026-11-22",
    locked: false,
    busy: false,
    submit: (call) => {
      writes.push(call);
    },
    saved: () => {},
    openCreated: () => {},
    park: () => {},
    request: 0,
    resolved: () => {},
  });
  controller.resolve(
    stored("FREQ=DAILY").recurrence,
    { ...valuesOf(secondVersion), rule: stored("FREQ=DAILY").recurrence },
    new Event("click"),
    () => {},
    undefined,
    preserved?.action,
  );
  const [[name, payload]] = route(writes[0] as TaskCall);
  expect(name).toBe("setRecurrence");
  expect(
    (payload as { payload: { from_version: number } }).payload.from_version,
  ).toBe(secondVersion.version);
});
