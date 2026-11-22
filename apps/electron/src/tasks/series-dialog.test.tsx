import { expect, it } from "@effect/vitest";
import type { SeriesRule } from "@todo/contract";
import { Dialog } from "@ui-sdk/react/dialog";
import { renderToStaticMarkup } from "react-dom/server";
import { ConflictActions } from "./series-conflict.tsx";
import {
  SeriesDialogBody,
  type SeriesDialogProps,
  SeriesFooter,
} from "./series-dialog.tsx";
import { seriesControls } from "./series-dialog-state.ts";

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
  onCreate: () => {},
  onSave: () => {},
  onSkip: () => {},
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

it("draws Depends on with Add… disabled for the reason, on Create only", () => {
  const html = render({});
  expect(text(html)).toContain("Depends on");
  const add = button(html, "Add…") ?? "";
  expect(add).toContain('aria-disabled="true"');
  // Product copy names no milestone, round, unit or Task id: it says only that it is not there yet.
  expect(add).toContain('title="Not available yet"');
  expect(html).toContain("<small>Not available yet</small>");
  expect(text(html) + add).not.toMatch(/round|milestone|M5-|P1 [0-9a-f]{8}/i);
  expect(text(render({ stored: stored("FREQ=DAILY") }))).not.toContain(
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

const standing = (
  reviewed = false,
  review: () => void = () => {},
  fields: NonNullable<
    Parameters<typeof SeriesFooter>[0]["conflict"]
  >["fields"] = [],
) => ({
  version: 9,
  reviewed,
  review,
  startFrom: () => {},
  fields,
});

it("on a conflict keeps the draft, disables Save and Skip with the reason, and offers Review conflict", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    alert:
      "The Task Version is stale. Review the current Task before making another edit.",
    conflict: standing(),
  });
  expect(button(html, "Review conflict")).toBeDefined();
  expect(button(html, "Start from Version 9")).toBeUndefined();
  for (const name of ["Skip Occurrence", "Save Series"]) {
    const markup = button(html, name) ?? "";
    expect(markup).toContain('aria-disabled="true"');
    expect(markup).toContain('aria-describedby="series-conflict-reason"');
    expect(markup).not.toMatch(/\sdisabled=/);
  }
  // The note is the copy the L3 set: the Version from the data, nothing sent, the next step.
  expect(html).toMatch(
    /id="series-conflict-reason"[^>]*>Version 9 was accepted since you opened this Task\. Your changes are kept and not sent\. Review the conflict first\.</,
  );
  expect(html).not.toContain("is stale");
  // The draft is still the draft: the weekly cards and days stand as they were.
  expect(html.match(/role="radio"[^>]*aria-checked="true"/g)).toHaveLength(1);
  expect(html).not.toContain('aria-label="Conflict comparison"');
});

it("says the conflict first: the note and its action come before the controls, so Compact shows them without scrolling", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    conflict: standing(),
  });
  const order = [
    "</header>",
    'class="series-conflict-block"',
    "Review conflict",
    'class="series-controls"',
    'class="series-side"',
    'class="series-footer"',
  ].map((marker) => html.indexOf(marker));
  expect(order.every((index) => index >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  // And the action is in the block, not left at the end of the dialog beside Save and Skip.
  expect(html.slice(html.indexOf('class="series-footer"'))).not.toContain(
    "Review conflict",
  );
});

it("Review conflict shows the rule and each field Save would carry, against the latest, read only, and offers Start from Version N", () => {
  const reviewed = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
    conflict: standing(true, undefined, [
      {
        key: "title",
        label: "Title",
        yours: "Reviewed metrics",
        latest: "Review the release metrics",
        hidden: false,
      },
    ]),
  });
  const comparison =
    reviewed.match(
      /<dl[^>]*aria-label="Conflict comparison"[\s\S]*?<\/dl>/,
    )?.[0] ?? "";
  expect(text(comparison)).toBe(
    "Your rule Weekly on chosen days FREQ=WEEKLY;BYDAY=MO,WE,FR Latest accepted · Version 9 Weekly on chosen days FREQ=WEEKLY;BYDAY=MO,WE,FR Title Yours Reviewed metrics Version 9 Review the release metrics",
  );
  expect(comparison).not.toMatch(/<(button|input|select)/);
  // Once reviewed the note names the next step, Review conflict is gone and Start from Version N is in
  // its place; Save and Skip are still not available until the person starts from it.
  expect(reviewed).toContain(
    "Your changes are kept and not sent. Start from Version 9 to apply your changes again.",
  );
  expect(button(reviewed, "Review conflict")).toBeUndefined();
  expect(button(reviewed, "Start from Version 9")).toBeDefined();
  expect(button(reviewed, "Save Series")).toContain('aria-disabled="true"');
  expect(button(reviewed, "Skip Occurrence")).toContain('aria-disabled="true"');
});

it("after Start from Version N the dialog holds the latest rule, shows the earlier draft read only, and Save waits for a change", () => {
  const html = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE"),
    reference: {
      version: 9,
      fields: [],
      rule: {
        yours: { name: "Daily", rrule: "FREQ=DAILY" },
        latest: {
          name: "Weekly on chosen days",
          rrule: "FREQ=WEEKLY;BYDAY=MO,WE",
        },
      },
    },
  });
  expect(text(html)).toContain("Started from Version 9");
  expect(text(html)).toContain("Your earlier rule Daily FREQ=DAILY");
  expect(text(html)).not.toContain("was accepted since you opened this Task");
  // The cards and the rule preview are the latest accepted rule, not the stale draft.
  expect(html.match(/role="radio"[^>]*aria-checked="true"/g)).toHaveLength(1);
  expect(html).toMatch(
    /aria-checked="true"[^>]*>(?:(?!<\/button>).)*Weekly on chosen days/s,
  );
  // Nothing differs from Version 9 yet, so Save has nothing to send; Skip is available again.
  expect(button(html, "Save Series")).toContain('aria-disabled="true"');
  expect(button(html, "Skip Occurrence")).not.toContain("aria-disabled");
  // Without the reference (before a conflict) Save Series is as c16 draws it.
  expect(
    button(
      render({ stored: stored("FREQ=WEEKLY;BYDAY=MO,WE") }),
      "Save Series",
    ),
  ).not.toContain("aria-disabled");
  // The editor's field draft differing from its base also gives Save something to send.
  const changed = render({
    stored: stored("FREQ=WEEKLY;BYDAY=MO,WE"),
    dirty: true,
    reference: { version: 9, fields: [] },
  });
  expect(button(changed, "Save Series")).not.toContain("aria-disabled");
});

it("presses on Save and Skip send nothing on a conflict; Review conflict only reviews", () => {
  const controls = seriesControls({
    stored: true,
    custom: false,
    valid: true,
    locked: false,
    conflict: true,
  });
  let reviews = 0;
  const pressed = footerPresses(
    controls,
    true,
    standing(false, () => reviews++),
  );
  expect(pressed).toEqual({
    names: ["Skip Occurrence", "Save Series"],
    calls: [],
    prevented: 2,
  });
  // Review conflict is the block's action, not the footer's: it only reviews and sends nothing.
  const reviewing = ConflictActions({
    conflict: standing(false, () => reviews++),
    onStart: () => {},
  });
  const review = (
    reviewing.props as {
      children: { props: { onClick: (event: unknown) => void } };
    }
  ).children;
  review.props.onClick({
    preventDefault: () => {},
    nativeEvent: new Event("click"),
  });
  expect(reviews).toBe(1);
});
