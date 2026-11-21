import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createContrast } from "./auth-visual-metrics.ts";
import { authWindow, object } from "./auth-window.ts";
import { expectControlRadius } from "./control-token-probe.ts";
import {
  compactQuickAddGeometry,
  panelGeometry,
  revealColumns,
} from "./task-details-geometry.ts";

export const taskDetailsCaptures = [
  "m47-r2-wide-rest",
  "m47-r2-wide-revealed",
  "m47-r2-compact-rest",
  "m47-r2-compact-revealed",
  "m47-r2-wide-edit",
  "m47-r2-compact-history",
] as const;

type Probe = Parameters<typeof authWindow>;

function controlMetrics(contrast: ReturnType<typeof createContrast>) {
  return Array.from(document.querySelectorAll("button")).flatMap((button) => {
    const name =
      button.getAttribute("aria-label") ?? button.textContent?.trim();
    if (
      !name ||
      !["Add task", "Task actions", "Open History"].includes(name) ||
      !button.getClientRects().length ||
      button.closest("[hidden], [inert]")
    )
      return [];
    const css = getComputedStyle(button);
    let parent: Element | null = button;
    let fill = css.backgroundColor;
    while (parent && fill === "rgba(0, 0, 0, 0)") {
      parent = parent.parentElement;
      if (parent) fill = getComputedStyle(parent).backgroundColor;
    }
    const disabled = button.matches(":disabled,[aria-disabled=true]");
    const range = document.createRange();
    range.selectNodeContents(button);
    const form = document.querySelector(".task-editor form");
    return [
      {
        name,
        disabled,
        opacity: css.opacity,
        textContrast: contrast(css.color, fill),
        height: button.getBoundingClientRect().height,
        textOffset:
          name === "Open History" && form
            ? range.getBoundingClientRect().left -
              form.getBoundingClientRect().left
            : null,
        focusVisible: button.matches(":focus-visible"),
        outline: css.outlineWidth,
      },
    ];
  });
}

export async function probeTaskDetailsStock({
  send,
  entry,
  signal,
  home,
  report,
}: {
  send: Probe[0];
  entry: Probe[1];
  signal: Probe[2];
  home: string;
  report: (fields: object) => void;
}) {
  const win = await authWindow(send, entry, signal);
  const input = object(
    JSON.parse(await readFile(join(home, "auth-input.json"), "utf8")),
  );
  assert.equal(typeof input.passphrase, "string");
  const port = Number(process.env.TODO_ELECTRON_SCRATCH_PORT);
  assert.ok(
    Number.isInteger(port) && port > 0 && port !== 4310 && port !== 14310,
  );

  let credential: string | undefined;
  async function request(path: string, method = "GET", body?: object) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      signal,
      redirect: "error",
      headers: {
        ...(body && { "content-type": "application/json" }),
        ...(credential && { authorization: `Bearer ${credential}` }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    assert.equal(
      response.status,
      method === "DELETE" ? 204 : 200,
      `${method} ${path}`,
    );
    return method === "DELETE" ? undefined : response.json();
  }
  const issued = object(
    await request("/auth/sessions", "POST", { passphrase: input.passphrase }),
  );
  assert.equal(typeof issued.credential, "string");
  credential = issued.credential;
  const profiles = await request("/profiles");
  assert.ok(Array.isArray(profiles));
  const profile = profiles.map(object).find(({ name }) => name === "Team 2");
  assert.ok(profile && typeof profile.id === "string");
  const path = `/profiles/${profile.id}/tasks`;

  const title = "Prepare launch notes";
  const externalId = "release-planning-27";
  const target = "https://example.test/release-notes";
  const task = object(
    await request(path, "POST", {
      title,
      description: "Ask the release team for sign-off.",
      priority: "P1",
      project_name: "Launch",
      tag_names: ["ops"],
      due_at: { kind: "date", date: "2026-11-25" },
      scheduled_at: {
        kind: "instant",
        utc: "2026-11-24T14:00:00Z",
        time_zone: "America/Bogota",
      },
      energy: 2,
      estimate_min: 45,
      external_id: externalId,
      attachments: [{ kind: "link", name: "Release notes", url: target }],
    }),
  );
  assert.equal(typeof task.id, "string");
  const copy = `Copy Task id ${task.id}`;
  await win.evaluate(`(() => {
    window.taskObservations = [];
    window.addEventListener("todo:diagnostic", event => window.taskObservations.push(event.detail));
  })()`);
  await win.fill("Passphrase", input.passphrase);
  await win.key("Enter");
  await win.click("button", "Team 2");
  await win.click("button", `Open ${title}`);
  await win.find("textbox", "Title");
  await win.find("textbox", "Description");

  async function controls(stage: string, expected: Record<string, boolean>) {
    const results = await win.evaluate(
      `(${controlMetrics})( (${createContrast})() )`,
    );
    assert.ok(Array.isArray(results));
    const actual = results.map(object);
    for (const [name, disabled] of Object.entries(expected)) {
      const control = actual.find((entry) => entry.name === name);
      assert.ok(control, `${stage} renders ${name}`);
      assert.equal(
        control.disabled,
        disabled,
        `${stage} ${name} disabled flag`,
      );
      assert.equal(control.opacity, "1", `${stage} ${name} full opacity`);
      if (!disabled) {
        assert.ok(
          Number(control.textContrast) >= 4.5,
          `${stage} ${name} contrast ${control.textContrast}`,
        );
      }
      assert.ok(Number(control.height) >= 32, `${stage} ${name} target height`);
      if (name === "Open History")
        assert.equal(
          control.textOffset,
          0,
          "Open History text aligns with the form",
        );
    }
    report({ kind: "m47-control-state", stage, actual });
  }

  function fieldValue(name: string) {
    return win.evaluate(
      `document.querySelector('.shell-detail [name=${name}]')?.value`,
    );
  }
  const focus = () =>
    win.evaluate(`(() => {
    const node = document.activeElement;
    const text = node?.matches("input, textarea") ? node.value : node?.getAttribute("aria-label") ?? node?.textContent?.trim();
    return [node?.getAttribute("name"), text, node?.matches(":focus-visible")];
  })()`);
  async function absent(name: string, role?: string) {
    await win.waitFor(
      async () =>
        !(await win.elements()).some(
          (node) => node.name === name && (!role || node.role === role),
        ),
      `Expected ${name} absent`,
    );
  }
  const historyRow = () =>
    win.evaluate(
      "document.querySelector('section[aria-label=\"History\"] li')?.textContent",
    );
  async function readHistoryRow(seq: number) {
    await win.click("button", "Open History");
    await win.find("region", "History");
    await win.waitFor(
      async () => (await historyRow()) === `${seq} · TaskCreated · committed`,
      `Expected History row ${seq}`,
    );
    const gap =
      await win.evaluate(`document.querySelector(".task-history-result").getBoundingClientRect().top -
      document.querySelector(".task-history").getBoundingClientRect().bottom`);
    assert.equal(gap, 8, "History uses the near gap");
    report({ kind: "m47-history-gap", seq, gap });
  }
  const detailText = JSON.stringify([
    ["Due", "November 25, 2026"],
    ["Scheduled", "November 24, 2026 at 9:00 AM · America/Bogota"],
    ["Recurrence", "—"],
    ["Priority", "P1"],
    ["Project", "Launch"],
    ["Tags", "ops"],
    ["External id", ""],
    ["Energy", "2"],
    ["Estimate", "45 min"],
    ["Attachments", "Release notes"],
  ]);
  async function details(stage: string) {
    const rows =
      await win.evaluate(`Array.from(document.querySelectorAll(".task-details section > dl > div")).map(row => [
      row.querySelector("dt")?.textContent, row.querySelector("dd")?.textContent,
    ])`);
    assert.deepEqual(rows, JSON.parse(detailText), stage);
    assert.equal(
      await win.evaluate(
        `document.querySelector(".task-editor")?.textContent.includes("Profile · Team 2")`,
      ),
      true,
    );
    assert.equal(
      await win.evaluate(
        `document.querySelector(".task-version")?.textContent`,
      ),
      "open · Version 1",
    );
    assert.equal(
      await win.evaluate(
        `document.querySelector(".shell-detail")?.textContent.includes(${JSON.stringify(task.id)})`,
      ),
      true,
    );
    await absent(externalId);
    await absent(target);
    await expectControlRadius(
      win,
      stage,
      [
        "Back to tasks",
        "Task actions",
        "Open History",
        "Reveal External id",
        "Reveal Release notes",
      ],
      report,
    );
  }

  await controls("Wide selected", {
    "Add task": false,
    "Task actions": false,
    "Open History": false,
  });
  await details("Wide, at rest");
  await readHistoryRow(8);
  const wideDraft = "Keep my wide draft";
  await win.fill("Title", wideDraft);
  await controls("Wide dirty", {
    "Add task": false,
    "Task actions": true,
    "Open History": false,
  });
  await win.click("button", "Add task");
  await win.find("dialog", "Add task");
  assert.equal(
    await win.evaluate("document.activeElement.getAttribute('name')"),
    "title",
    "Quick add focuses Title",
  );
  await win.fillFocused("Paused scratch add");
  await win.key("Escape");
  await absent("Add task", "dialog");
  assert.deepEqual(await focus(), [null, "Add task", true]);
  assert.equal(await fieldValue("title"), wideDraft);

  await win.key("Enter");
  await win.find("dialog", "Add task");
  assert.equal(
    await win.evaluate("document.activeElement.value"),
    "Paused scratch add",
  );
  await win.fillFocused("Created beside the wide draft");
  await win.key("Enter");
  await absent("Add task", "dialog");
  await win.find("button", "Open Created beside the wide draft");
  assert.equal(await fieldValue("title"), wideDraft);
  const stored = object(await request(`${path}/${task.id}`));
  assert.deepEqual([stored.title, stored.version], [title, 1]);

  async function backAndCreate(mode: "Wide" | "Compact", newTitle: string) {
    await win.click("button", "Back to tasks");
    await absent("Edit task", "region");
    assert.equal(
      await win.evaluate("document.activeElement.getAttribute('aria-label')"),
      `Open ${title}`,
      `${mode} Back restores the Task row focus`,
    );
    if (mode === "Compact") {
      const geometry = await win.evaluate(`(${compactQuickAddGeometry})()`);
      assert.deepEqual(
        geometry,
        { text: "", icon: true, trailingOffset: 0 },
        "Compact list Quick add is a trailing icon",
      );
      report({ kind: "m47-compact-quick-add", geometry });
    }
    await controls(`${mode} list`, { "Add task": false });
    await win.click("button", "Add task");
    await win.find("dialog", "Add task");
    assert.equal(await win.evaluate("document.activeElement.value"), "");
    if (mode === "Compact") {
      await win.click("button", "Cancel");
      await absent("Add task", "dialog");
      await win.click("button", "Add task");
      await win.find("dialog", "Add task");
    }
    await win.fillFocused(newTitle);
    await win.key("Enter");
    await absent("Add task", "dialog");
    await win.click("button", `Open ${title}`);
    await win.find("textbox", "Title");
    assert.equal(
      await fieldValue("title"),
      wideDraft,
      `${mode} recovers the parked Title`,
    );
  }
  await backAndCreate("Wide", "Created while the Wide draft was parked");

  await win.click("button", "Compact mode");
  await win.waitFor(
    async () =>
      (await win.evaluate(
        'document.querySelector(".todo-shell").dataset.layout',
      )) === "compact",
    "Compact layout",
  );
  await win.click("tab", "Title");
  await win.key("ArrowRight");
  assert.deepEqual(await focus(), [null, "Description", true]);
  await win.key("Tab");
  await win.find("textbox", "Description");
  assert.deepEqual(await focus(), [
    "description",
    "Ask the release team for sign-off.",
    true,
  ]);
  await win.fill("Description", "Keep my description draft");
  await win.click("tab", "Description");
  await win.key("ArrowLeft");
  assert.deepEqual(await focus(), [null, "Title", true]);
  await win.key("Tab");
  await win.find("textbox", "Title");
  assert.deepEqual(await focus(), ["title", wideDraft, true]);
  assert.equal(await fieldValue("title"), wideDraft);
  assert.deepEqual(
    await win.evaluate(`Array.from(document.querySelectorAll(
    ".task-field-tabs ~ [data-slot=tabs-panel] label"
  )).map(label => [label.textContent, label.getBoundingClientRect().height])`),
    [
      ["Title", 1],
      ["Description", 0],
    ],
  );

  await controls("Compact dirty", {
    "Task actions": true,
    "Open History": false,
  });
  await absent("Add task", "button");
  await backAndCreate("Compact", "Created aside the Compact draft");
  assert.equal(await fieldValue("description"), "Keep my description draft");
  const listed = await request(path);
  assert.ok(Array.isArray(listed));
  assert.equal(
    listed
      .map(object)
      .filter(({ title }) => title === "Created aside the Compact draft")
      .length,
    1,
  );

  await win.click("button", copy);
  await win.find("StaticText", "Task id copied");
  assert.equal(
    await win.evaluate(
      `document.querySelector(".shell-detail .task-identity [role=status]")?.textContent`,
    ),
    "Task id copied",
  );
  await absent("Task id copied");
  await win.click("button", copy);
  await win.find("StaticText", "Task id copied");
  await win.click("button", "Cancel");
  await win.click("button", "Open Review Team 2 release");
  await absent("Task id copied");
  assert.equal(await fieldValue("title"), "Review Team 2 release");
  assert.equal(
    await historyRow(),
    undefined,
    "History clears on selection retirement",
  );
  await readHistoryRow(4);
  await win.evaluate(
    'document.querySelector(".shell-detail").scrollTo(0, 0); true',
  );
  await win.capture(home, "m47-r2-compact-history");

  await win.click("button", "Cancel");
  await win.click("button", "Navigate tasks");
  await win.click("menuitem", "Expand window");
  await win.click("button", `Open ${title}`);
  await win.capture(home, "m47-r2-wide-edit");

  async function captures(offset: 0 | 2, stage: string) {
    await details(`${stage}, at rest`);
    const before = object(await win.evaluate(`(${panelGeometry})()`));
    await win.evaluate(
      'document.querySelector(".task-details").scrollIntoView({block:"start"}); true',
    );
    const after = object(await win.evaluate(`(${panelGeometry})()`));
    assert.deepEqual(
      [before.top, after.top, before.bottom, after.bottom, after.pageScroll],
      [0, 0, after.viewport, after.viewport, 0],
      "Panel reaches the viewport bottom before and after scrolling",
    );
    assert.ok(
      Number(after.scroll) > Number(before.scroll),
      "Details scroll inside the panel",
    );
    const columns = object(await win.evaluate(`(${revealColumns})()`));
    assert.deepEqual(
      [columns.project, columns.externalSwitch, columns.attachmentSwitch],
      [columns.priority, columns.priority, columns.priority],
      "Switches share the value column",
    );
    assert.deepEqual(
      [
        columns.externalWeight,
        columns.attachmentWeight,
        columns.standardWeight,
      ],
      ["650", "650", "650"],
      "Reveal keys match the other key weights",
    );
    report({ kind: "m47-round2-geometry", stage, before, after, columns });
    await win.capture(home, taskDetailsCaptures[offset]);
    await win.click("switch", "Reveal External id");
    await win.find("StaticText", externalId);
    await win.click("switch", "Reveal Release notes");
    await win.find("StaticText", target);
    await win.evaluate(`Array.from(document.querySelectorAll(".task-detail-attachments span"))
      .find(node => node.textContent === ${JSON.stringify(target)})
      ?.scrollIntoView({block:"end", inline:"nearest"}); true`);
    await expectControlRadius(
      win,
      `${stage}, revealed`,
      ["Reveal External id", "Reveal Release notes"],
      report,
      "Reveal Release notes",
    );
    const revealed = object(await win.evaluate(`(${revealColumns})()`));
    assert.deepEqual(
      [revealed.externalValue, revealed.attachmentValue],
      [columns.priority, columns.priority],
      "Revealed values share the value column",
    );
    report({ kind: "m47-round2-revealed", stage, revealed });
    await win.capture(home, taskDetailsCaptures[offset === 0 ? 1 : 3]);
  }

  await captures(0, "Wide");
  await win.click("switch", "Reveal External id");
  await win.click("switch", "Reveal Release notes");
  await win.click("button", "Compact mode");
  await win.waitFor(
    async () =>
      (await win.evaluate(
        'document.querySelector(".todo-shell").dataset.layout',
      )) === "compact",
    "Compact capture layout",
  );
  await captures(2, "Compact");

  await request("/auth/session", "DELETE");
  const observations = await win.evaluate("window.taskObservations");
  assert.ok(Array.isArray(observations));
  const events = observations.map(object);
  for (const [id, subtype, inputKind, mode] of [
    ["I11", "openQuickAdd", "pointer", "full"],
    ["I11", "sheetAdd", "keyboard", "full"],
    ["I11", "sheetAdd", "keyboard", "compact"],
    ["I09", "cancelDraft", "keyboard", "full"],
    ["I07", "closeInspector", "pointer", "full"],
    ["I07", "compactBack", "pointer", "compact"],
    ["I15", "openHistory", "pointer", "full"],
    ["I09", "copyTaskId", "pointer", undefined],
    ["I08", "toggleMetadata", "pointer", undefined],
  ]) {
    const starts = events.filter(
      (event) =>
        event.name === "ui.input.observed" &&
        object(event.category).inventory_id === id &&
        object(event.category).subtype === subtype &&
        event.input_kind === inputKind &&
        (mode === undefined || event.mode === mode),
    );
    assert.ok(starts.length, `Expected trusted input ${id} ${subtype} ${mode}`);
    assert.ok(
      starts.some(({ trace_id }) =>
        events.some(
          (event) =>
            event.name === "ui.result.committed" &&
            event.trace_id === trace_id &&
            event.render_stage === "layout_complete",
        ),
      ),
      `Expected layout endpoint for ${subtype}`,
    );
  }
  report({ kind: "m47-details-witness", trustedInteractions: events });
}
