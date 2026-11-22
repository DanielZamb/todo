import { expect, it } from "@effect/vitest";
import { seriesRuleForTask } from "@todo/client-core";
import { SeriesRule, Task } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskDetails } from "./task-details.tsx";

const instant = Task.fields.created_at.make("2026-11-21T00:00:00Z");
const task = Task.make({
  id: Task.fields.id.make("task-1"),
  profile_id: Task.fields.profile_id.make("profile-1"),
  version: Task.fields.version.make(1),
  status: "open",
  title: "Prepare notes",
  description: null,
  project_id: null,
  priority: "P3",
  scheduled_at: null,
  due_at: null,
  energy: null,
  estimate_min: null,
  source: "manual",
  tags: [],
  occurrence: null,
  created_at: instant,
  updated_at: instant,
  completed_at: null,
  deleted_at: null,
});

it("renders the supported missing values alongside the Task's Priority", () => {
  const html = renderToStaticMarkup(
    <TaskDetails task={task} catalog={{ projects: [], tags: [] }} />,
  );
  expect(html.match(/<h3[^>]*>[^<]+<\/h3>/g)).toEqual([
    '<h3 tabindex="-1">When</h3>',
    "<h3>Details</h3>",
    "<h3>Effort</h3>",
    "<h3>Attachments</h3>",
  ]);
  expect(html.match(/<dt[^>]*>[^<]+<\/dt><dd>—<\/dd>/g)).toEqual([
    "<dt>Due</dt><dd>—</dd>",
    "<dt>Scheduled</dt><dd>—</dd>",
    "<dt>Project</dt><dd>—</dd>",
    "<dt>Tags</dt><dd>—</dd>",
    "<dt>Energy</dt><dd>—</dd>",
    "<dt>Estimate</dt><dd>—</dd>",
  ]);
  expect(html).toContain(
    '<dt>Priority</dt><dd><span class="task-detail-priority" data-priority="P3">P3</span></dd>',
  );
  expect(html).toContain(
    'Recurrence</dt><dd><div class="series-recurrence-value"><div class="series-recurrence-summary">Once</div><button type="button" class="series-recurrence-action" aria-label="Recurrence"',
  );
  expect(html).toContain("Create Series…");
  expect(html).toContain(
    '<dt class="sr-only">Attachments</dt><dd class="task-detail-attachments">None</dd>',
  );
});

it("draws the Repeat glyph before the Recurrence label and on no other label", () => {
  const html = renderToStaticMarkup(
    <TaskDetails task={task} catalog={{ projects: [], tags: [] }} />,
  );
  const labels = [...html.matchAll(/<dt[^>]*>(.*?)<\/dt>/g)].map(
    (match) => match[1] ?? "",
  );
  const drawn = labels.filter((label) => label.includes("<svg"));
  expect(drawn).toHaveLength(1);
  expect(drawn[0]).toMatch(
    /^<svg aria-hidden="true"[^>]*>.*<\/svg>Recurrence$/,
  );
});

it("renders populated Effort and omits the unrevealed External id", () => {
  const html = renderToStaticMarkup(
    <TaskDetails
      task={{
        ...task,
        energy: 2,
        estimate_min: 45,
        external_id: "private-fixture-id",
      }}
      catalog={{ projects: [], tags: [] }}
    />,
  );
  expect(html).toContain("<dt>Energy</dt><dd>2</dd>");
  expect(html).toContain("<dt>Estimate</dt><dd>45 min</dd>");
  expect(html).toContain('aria-label="Reveal External id"');
  expect(html).toContain('aria-checked="false"');
  expect(html).not.toContain("private-fixture-id");
});

it("renders an Occurrence date and conceals file and image targets", () => {
  const year = new Date().getFullYear();
  const [Occurrence] = Task.fields.occurrence.members;
  const [File, Image] = Task.fields.attachments.schema.value.members;
  const occurrence = Occurrence.make({
    date: Occurrence.fields.date.make(`${year}-11-25`),
    id: Occurrence.fields.id.make("occurrence-1"),
    series_id: Occurrence.fields.series_id.make("series-1"),
  });
  const attachments = [
    File.make({
      id: File.fields.id.make("file-1"),
      kind: "file",
      label: "Agenda",
      path: "/fixture/agenda.txt",
      added_at: instant,
    }),
    Image.make({
      id: Image.fields.id.make("image-1"),
      kind: "image",
      name: "Planning sketch",
      path: "/fixture/sketch.png",
      added_at: instant,
    }),
  ];
  const html = renderToStaticMarkup(
    <TaskDetails
      task={{ ...task, occurrence, attachments }}
      catalog={{ projects: [], tags: [] }}
    />,
  );
  expect(html).toContain(
    `Recurrence</dt><dd><div class="series-recurrence-value"><div class="series-recurrence-summary"><time dateTime="${year}-11-25">November 25</time></div><span class="sr-only" role="status"></span></div></dd>`,
  );
  expect(html).toContain('aria-label="Reveal Agenda"');
  expect(html).toContain('aria-label="Reveal Planning sketch"');
  expect(html).not.toContain("/fixture/");
});

const editable = {
  task,
  catalog: { projects: [], tags: [] },
  values: {
    title: task.title,
    description: task.description,
    priority: "P2" as const,
    energy: 4,
  },
  onEdit: () => {},
  locked: false,
};

it("draws Priority and Energy as pickers when the Task is editable", () => {
  const html = renderToStaticMarkup(<TaskDetails {...editable} />);
  expect(html).toContain('aria-label="Priority"');
  expect(html).toContain('aria-label="Energy"');
  expect(html.match(/role="radiogroup"/g)).toHaveLength(2);
  expect(html.match(/data-priority="P[1-4]"/g)).toHaveLength(4);
  expect(html).toMatch(/data-priority="P2"[^>]*aria-checked="true"/);
  expect(html.match(/aria-label="Energy [1-5]"/g)).toHaveLength(5);
  expect(html).toMatch(
    /aria-label="Energy 4" title="Select again to clear"[^>]*aria-checked="true"/,
  );
  expect(html.match(/Select again to clear/g)).toHaveLength(1);
});

it("checks no Energy step when Energy is cleared", () => {
  const html = renderToStaticMarkup(
    <TaskDetails {...editable} values={{ ...editable.values, energy: null }} />,
  );
  expect(html).not.toContain("Select again to clear");
  const energy = html.slice(html.indexOf('aria-label="Energy"'));
  expect(energy.slice(0, energy.indexOf("</dl>"))).not.toContain(
    'aria-checked="true"',
  );
});

it("keeps the pickers focusable but unchangeable while the editor is locked", () => {
  const html = renderToStaticMarkup(<TaskDetails {...editable} locked />);
  expect(html.match(/data-readonly=""/g)?.length).toBeGreaterThanOrEqual(2);
});

it("marks each row with its Compact field and the active one", () => {
  const html = renderToStaticMarkup(
    <TaskDetails {...editable} activeField="priority" />,
  );
  expect(
    [
      ...html.matchAll(
        /<div data-field="([a-z_]+)"( data-active="true" tabindex="-1")?>/g,
      ),
    ].map(([, field, active]) => [field, Boolean(active)]),
  ).toEqual([
    ["when", false],
    ["when", false],
    ["recurrence", false],
    ["priority", true],
    ["project", false],
    ["tags", false],
    ["energy", false],
    ["estimate", false],
    ["attachments", false],
  ]);
});

it("draws an External id only when it has a value, behind its reveal switch", () => {
  const empty = renderToStaticMarkup(<TaskDetails {...editable} />);
  expect(empty).not.toContain("External id");
  const filled = renderToStaticMarkup(
    <TaskDetails
      {...editable}
      task={{ ...task, external_id: "private-fixture-id" }}
    />,
  );
  expect(filled).toContain("<dt>External id</dt>");
  expect(filled).toContain('aria-label="Reveal External id"');
  expect(filled).not.toContain("private-fixture-id");
});

it("renders a legacy live rule only in the authorized Profile cut", () => {
  const DateTime = SeriesRule.fields.recurrence.fields.dtstart.members[1];
  const rule = SeriesRule.make({
    id: SeriesRule.fields.id.make("legacy-series:task-1"),
    recurrence: SeriesRule.fields.recurrence.make({
      dtstart: DateTime.make({
        kind: "date",
        date: DateTime.fields.date.make("2026-11-24"),
      }),
      rrule: "FREQ=DAILY;COUNT=3",
      exdate: [],
    }),
  });
  const snapshot = {
    profile_id: task.profile_id,
    series: new Map([[rule.id, rule]]),
  };
  const renderIn = (cut: typeof snapshot) =>
    renderToStaticMarkup(
      <TaskDetails
        task={task}
        seriesRule={seriesRuleForTask(task, cut)}
        catalog={{ projects: [], tags: [] }}
      />,
    );
  expect(renderIn(snapshot)).toContain("<span>Custom rule</span>");
  expect(renderIn(snapshot)).not.toContain("FREQ=DAILY;COUNT=3");
  expect(renderIn(snapshot)).toContain('aria-label="Recurrence"');
  expect(
    renderIn({ ...snapshot, profile_id: Task.fields.profile_id.make("other") }),
  ).toContain(
    '<div class="series-recurrence-summary">Once</div><button type="button" class="series-recurrence-action" aria-label="Recurrence"',
  );
  expect(renderIn({ ...snapshot, series: new Map() })).toContain(
    "Create Series…",
  );
});
