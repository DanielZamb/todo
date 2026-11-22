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
    "<dt>Recurrence</dt><dd>—</dd>",
    "<dt>Project</dt><dd>—</dd>",
    "<dt>Tags</dt><dd>—</dd>",
    "<dt>External id</dt><dd>—</dd>",
    "<dt>Energy</dt><dd>—</dd>",
    "<dt>Estimate</dt><dd>—</dd>",
    '<dt class="sr-only">Attachments</dt><dd>—</dd>',
  ]);
  expect(html).toContain(
    '<dt>Priority</dt><dd><span class="task-detail-priority" data-priority="P3">P3</span></dd>',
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
  const [Occurrence] = Task.fields.occurrence.members;
  const [File, Image] = Task.fields.attachments.schema.value.members;
  const occurrence = Occurrence.make({
    date: Occurrence.fields.date.make("2026-11-25"),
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
    '<dt>Recurrence</dt><dd><time dateTime="2026-11-25">November 25, 2026</time></dd>',
  );
  expect(html).toContain('aria-label="Reveal Agenda"');
  expect(html).toContain('aria-label="Reveal Planning sketch"');
  expect(html).not.toContain("/fixture/");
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
  ).toContain("<dt>Recurrence</dt><dd>—</dd>");
  expect(renderIn({ ...snapshot, series: new Map() })).toContain(
    "<dt>Recurrence</dt><dd>—</dd>",
  );
});
