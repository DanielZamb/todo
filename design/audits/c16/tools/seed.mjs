import assert from "node:assert/strict";
import fixture from "./fixture.json" with { type: "json" };

const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: fixture.zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function fixtureDay() {
  return calendar.format(new Date());
}

function onDay(day, offset) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function dateValue(day, offset) {
  return { kind: "date", date: onDay(day, offset) };
}

function scheduledValue(day, [offset, time]) {
  if (!time) return dateValue(day, offset);
  return {
    kind: "instant",
    utc: new Date(`${onDay(day, offset)}T${time}:00-05:00`).toISOString(),
    time_zone: fixture.zone,
  };
}

export async function seed({ origin, passphrase, day, candidate, signal }) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/u);
  assert.ok(!/:(?:4310|14310)$/u.test(origin));
  assert.equal(day, fixtureDay());
  let credential;
  async function call(path, method = "GET", body) {
    const headers = new Headers();
    if (credential) headers.set("authorization", `Bearer ${credential}`);
    if (body) headers.set("content-type", "application/json");
    const response = await fetch(origin + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal,
    });
    const payload = await response.json();
    assert.equal(response.status, 200, `${method} ${path} returned ${response.status} ${payload._tag ?? payload.code ?? ""}`);
    return payload;
  }
  const issued = await call("/auth/sessions", "POST", { passphrase });
  assert.match(issued.credential, /^ses_[\da-f]{64}$/u);
  credential = issued.credential;
  const profiles = await call("/profiles");
  assert.equal(profiles.length, 2);
  const work = profiles.find(({ name }) => name.toLowerCase() === fixture.profile.toLowerCase());
  const personal = profiles.find(({ name }) => name.toLowerCase() === fixture.emptyProfile.toLowerCase());
  assert.ok(work && personal);
  const path = `/profiles/${encodeURIComponent(work.id)}`;
  const ids = new Map();
  const expectedFields = new Map();
  const seriesStarts = new Map();
  const version = (task) => candidate ? task.row_version : task.version;
  const taskPath = (id) => `${path}/tasks/${encodeURIComponent(id)}`;
  for (const entry of fixture.tasks) {
    const fields = {
      title: entry.title,
      priority: entry.priority,
      energy: entry.energy,
      estimate_min: entry.estimate,
      project_name: entry.project,
      ...(entry.description && { description: entry.description }),
      ...(entry.due !== undefined && { due_at: dateValue(day, entry.due) }),
      ...(entry.scheduled && { scheduled_at: scheduledValue(day, entry.scheduled) }),
      ...(entry.tags && { tag_names: entry.tags }),
      ...(entry.dependsOn && {
        depends_on: entry.dependsOn.map((title) => {
          const id = ids.get(title);
          assert.ok(id);
          return id;
        }),
      }),
    };
    const creating = entry.title === fixture.history.task
      ? { ...fields, description: fixture.history.before }
      : fields;
    const task = entry.series
      ? await call(`${path}/series`, "POST", {
          task: creating,
          recurrence: { dtstart: fields.scheduled_at, rrule: entry.series, exdate: [] },
        })
      : await call(`${path}/tasks`, "POST", creating);
    assert.equal(task.title, entry.title);
    assert.equal(version(task), 1);
    ids.set(entry.title, task.id);
    if (entry.series) seriesStarts.set(entry.title, fields.scheduled_at);
    expectedFields.set(entry.title, fields);
    if (entry.title === fixture.history.task) {
      await call(taskPath(task.id), "PATCH", {
        from_version: 1,
        changes: { description: fields.description },
      });
    }
    if (entry.closed) {
      await call(`${taskPath(task.id)}/transition`, "POST", {
        from_version: 1, action: "complete",
      });
    }
  }
  const catalog = await call(`${path}/catalog`);
  const projectList = await call(`${path}/projects`);
  const tagList = await call(`${path}/tags`);
  const projects = new Map(projectList.map(({ id, name }) => [id, name]));
  const tags = new Map(tagList.map(({ id, name }) => [id, name]));
  const tasks = await call(`${path}/tasks`);
  assert.equal(tasks.length, fixture.tasks.length);
  const byId = new Map(tasks.map(({ id, title }) => [id, title]));
  const titleFor = (id) => {
    const title = byId.get(id);
    assert.ok(title, "Unknown Task id in public readback");
    return title;
  };
  const publicTasks = [];
  for (const entry of fixture.tasks) {
    const task = await call(taskPath(ids.get(entry.title)));
    const expected = expectedFields.get(entry.title);
    assert.equal(task.title, entry.title);
    assert.equal(task.priority, entry.priority);
    assert.equal(task.energy, entry.energy);
    assert.equal(task.estimate_min, entry.estimate);
    assert.equal(projects.get(task.project_id), entry.project);
    assert.equal(task.description, entry.description ?? null);
    assert.deepEqual(task.due_at, expected.due_at ?? null);
    assert.deepEqual(task.scheduled_at, expected.scheduled_at ?? null);
    assert.deepEqual((task.tags ?? []).map((id) => tags.get(id)).sort(), (entry.tags ?? []).sort());
    assert.deepEqual((task.depends_on ?? []).map(titleFor).sort(), (entry.dependsOn ?? []).sort());
    assert.equal(task.status, entry.closed ? "done" : "open");
    assert.equal(version(task), entry.closed || entry.title === fixture.history.task ? 2 : 1);
    if (entry.series) assert.equal(task.occurrence?.date?.date ?? task.occurrence?.date, onDay(day, 1));
    publicTasks.push({
      title: task.title, project: entry.project, tags: entry.tags ?? [],
      priority: task.priority, energy: task.energy, estimate: task.estimate_min,
      due: task.due_at, scheduled: task.scheduled_at,
      status: task.status, version: version(task),
      dependsOn: (task.depends_on ?? []).map(titleFor).sort(),
      blocks: (task.blocks ?? []).map(titleFor).sort(),
      blocked: task.blocked ?? false, description: task.description,
      ...(entry.series && { seriesRule: entry.series }),
    });
  }
  const planning = {};
  for (const name of ["today", "overdue", "scheduled", "inbox"]) {
    const view = await call(`${path}/views/${name}?time_zone=${encodeURIComponent(fixture.zone)}`);
    planning[name] = view.groups.map((group) => ({
      name: group.name,
      tasks: group.tasks.map(({ id }) => titleFor(id)).sort(),
    }));
  }
  const history = await call(`${taskPath(ids.get(fixture.history.task))}/history`);
  assert.ok(history.length >= 2);
  const empty = await call(`/profiles/${encodeURIComponent(personal.id)}/tasks`);
  assert.deepEqual(empty, []);
  assert.equal(day, fixtureDay());
  return {
    publicState: {
      day, zone: fixture.zone, profiles: [work.name, personal.name],
      projects: [...projects.values()].sort(), tasks: publicTasks,
      planning, catalogDay: catalog.view_clock?.today ?? catalog.clock?.today,
      historyEntries: history.length, emptyCount: empty.length,
    },
    async mutationState() {
      const target = taskPath(ids.get(fixture.conflict.task));
      const task = await call(target);
      const history = await call(`${target}/history`);
      return { title: task.title, version: version(task),
        committedEdits: history.filter((entry) => entry.outcome === "committed" && entry.event.kind === "TaskEdited")
          .map((entry) => ({fromVersion: entry.from_version, toVersion: entry.to_version}))
          .sort((a, b) => a.toVersion - b.toVersion),
        refusals: history.filter(({ outcome }) => outcome === "rejected").map((entry) => ({
          fromVersion: entry.from_version, reason: entry.reason, event: entry.event.kind,
        })).sort((a, b) => a.fromVersion - b.fromVersion),
      };
    },
    async resolvedConflict() {
      const target = taskPath(ids.get(fixture.conflict.task));
      const saved = await call(target);
      const history = await call(`${target}/history`);
      assert.equal(saved.title, fixture.conflict.draft);
      assert.equal(version(saved), 4);
      const rejected = history.filter(({ outcome }) => outcome === "rejected").length;
      assert.equal(rejected, 1);
      return { title: saved.title, version: version(saved), rejected };
    },
    // Another client sets a Series' rule through the public API (a second writer for the Series conflict).
    async competeRule(title, rrule) {
      const target = taskPath(ids.get(title));
      const base = await call(target);
      await call(`${target}/series`, "PATCH", {
        from_version: version(base), changes: {},
        recurrence: { dtstart: seriesStarts.get(title), rrule, exdate: [] },
      });
      return version(await call(target));
    },
    async taskVersion(title) {
      return version(await call(taskPath(ids.get(title))));
    },
    async compete(title) {
      const target = taskPath(ids.get(fixture.conflict.task));
      const base = await call(target);
      const edited = await call(target, "PATCH", {
        from_version: version(base), changes: { title },
      });
      assert.equal(version(edited), version(base) + 1);
      return version(edited);
    },
  };
}
