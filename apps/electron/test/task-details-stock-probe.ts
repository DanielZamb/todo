import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createContrast } from "./auth-visual-metrics.ts";
import { authWindow, object } from "./auth-window.ts";
import { expectControlRadius } from "./control-token-probe.ts";
import {
  historyCaptures,
  probeHistoryNavigation,
} from "./history-stock-probe.ts";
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
  ...historyCaptures,
] as const;

type Probe = Parameters<typeof authWindow>;

function controlMetrics(contrast: ReturnType<typeof createContrast>) {
  return Array.from(document.querySelectorAll("button")).flatMap((button) => {
    const name =
      button.getAttribute("aria-label") ?? button.textContent?.trim();
    if (
      !name ||
      !["Quick add", "Task actions", "History"].includes(name) ||
      !button.getClientRects().length ||
      button.closest("[hidden], [inert]")
    )
      return [];
    const css = getComputedStyle(button);
    // The fill the text sits on: every layer from the page down to the control painted over the one above, because a
    // control can carry a translucent tint (the Compact History row's well) that contrast cannot be computed from alone.
    const layers: string[] = [];
    for (let node: Element | null = button; node; node = node.parentElement)
      layers.unshift(getComputedStyle(node).backgroundColor);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext("2d", { willReadFrequently: true });
    if (!paint) throw new Error("Missing color conversion.");
    paint.fillStyle = "rgb(255, 255, 255)";
    paint.fillRect(0, 0, 1, 1);
    for (const layer of layers) {
      paint.fillStyle = layer;
      paint.fillRect(0, 0, 1, 1);
    }
    const [red, green, blue] = paint.getImageData(0, 0, 1, 1).data;
    const fill = `rgb(${red}, ${green}, ${blue})`;
    const disabled = button.matches(":disabled,[aria-disabled=true]");
    return [
      {
        name,
        disabled,
        opacity: css.opacity,
        textContrast: contrast(css.color, fill),
        height: button.getBoundingClientRect().height,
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
  async function request(
    path: string,
    method = "GET",
    body?: object,
    status = method === "DELETE" ? 204 : 200,
  ) {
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
    assert.equal(response.status, status, `${method} ${path}`);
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
  await win.find("button", `Open ${title}`);
  await win.evaluate(`window.originalPlanningTaskOpener = Array.from(document.querySelectorAll(".task-open"))
    .find(node => node.getAttribute("aria-label") === ${JSON.stringify(`Open ${title}`)}); true`);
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
  // The Details rows of the Task. Closing the editor parks its draft (it never drops one), so once the probe has set the
  // Priority to P2 in the Compact draft the Task opens with that value on show, the saved Version still 1.
  const detailText = (priority: "P1" | "P2") =>
    JSON.stringify([
      ["Due", "November 25"],
      ["Scheduled", "November 24 at 9:00 AM"],
      ["Recurrence", "OnceCreate Series…"],
      ["Priority", priority],
      ["Project", "Launch"],
      ["Tags", "ops"],
      ["External id", ""],
      ["Energy", "2"],
      ["Estimate", "45 min"],
    ]);
  async function details(stage: string, priority: "P1" | "P2" = "P1") {
    const rows =
      await win.evaluate(`Array.from(document.querySelectorAll(".task-details section > dl > div")).map(row => [
      row.querySelector("dt")?.textContent,
      row.querySelector('dd [role="radio"][aria-checked="true"]')?.textContent ?? row.querySelector("dd")?.textContent,
    ])`);
    const compact = stage.startsWith("Compact");
    // Wide draws Attachments as the first tab of the detail panel, not as a group of the Details; Compact keeps them as the
    // last Details row, drilled into (round 4).
    assert.deepEqual(
      rows,
      compact
        ? [
            ...JSON.parse(detailText(priority)),
            ["Attachments", "Release notes"],
          ]
        : JSON.parse(detailText(priority)),
      stage,
    );
    assert.equal(
      await win.evaluate(
        compact
          ? `[document.querySelector('.task-details [data-group="Attachments"]') !== null,
            document.querySelector(".task-detail-tabs") === null].join()`
          : `[document.querySelector('.task-details [data-group="Attachments"]') === null,
            document.querySelector('.task-detail-tabs [role="tab"][aria-selected="true"]')?.textContent.replace(/\\d+$/, ""),
            document.querySelector(".task-detail-tabs .task-detail-attachments")?.textContent.includes("Release notes")].join()`,
      ),
      compact ? "true,true" : "true,Attachments,true",
      `${stage} Attachments are ${compact ? "a Details group" : "the first tab"}`,
    );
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
        ...(stage.startsWith("Compact")
          ? []
          : ["Reveal External id", "Reveal Release notes"]),
      ],
      report,
    );
  }

  await controls("Wide selected", {
    "Quick add": false,
    "Task actions": false,
  });
  await details("Wide, at rest");
  const wideDraft = "Keep my wide draft";
  const historyTask = { id: task.id, title };
  // The Task's own creation says what it set (fix round 1, R1): the History entry's lines are read from the entry.
  const createdContent = [
    ["8", "Title", title],
    ["8", "Priority", "P1"],
  ] as const;
  await win.fill("Title", wideDraft);
  await win.fill("Search tasks", "notes");
  await win.find("button", `Open ${title}`);
  await probeHistoryNavigation({
    win,
    home,
    mode: "full",
    task: historyTask,
    draft: wideDraft,
    rows: [["8", "Created", null]],
    stats: [
      ["Changes", "1"],
      ["Rejected", "0"],
      ["Version", "1"],
    ],
    created: String(task.created_at),
    content: createdContent,
    report,
  });
  assert.equal(
    await win.evaluate(
      "document.querySelector('[aria-label=\"Search tasks\"]').textContent",
    ),
    "notes",
    "History preserves established Task search text",
  );
  await win.fill("Search tasks", "");
  await controls("Wide dirty", {
    "Quick add": false,
    "Task actions": false,
  });
  await win.click("button", "Quick add");
  await win.find("dialog", "Add task");
  assert.equal(
    await win.evaluate("document.activeElement.getAttribute('name')"),
    "title",
    "Quick add focuses Title",
  );
  await win.fillFocused("Paused scratch add");
  await win.key("Escape");
  await absent("Add task", "dialog");
  assert.deepEqual(await focus(), [null, "Quick add", true]);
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
  assert.equal(
    await win.evaluate("window.originalPlanningTaskOpener?.isConnected"),
    false,
    "Quick add publishes replacement planning rows before Back",
  );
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
    await controls(`${mode} list`, { "Quick add": false });
    await win.click("button", "Quick add");
    await win.find("dialog", "Add task");
    assert.equal(await win.evaluate("document.activeElement.value"), "");
    if (mode === "Compact") {
      await win.click("button", "Cancel");
      await absent("Add task", "dialog");
      await win.click("button", "Quick add");
      await win.find("dialog", "Add task");
    }
    await win.fillFocused(newTitle);
    await win.key("Enter");
    await absent("Add task", "dialog");
    await win.click("button", `Open ${title}`);
    if (mode === "Compact") await win.click("button", "Title");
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
  assert.deepEqual(
    await win.evaluate(`(() => {
      const visible = (node) => node.getClientRects().length > 0;
      return [
        document.querySelector(".task-editor-question")?.textContent,
        Array.from(document.querySelectorAll(".task-editor-ask-option"), (node) => node.dataset.option).join(","),
        Array.from(document.querySelectorAll(".task-editor [data-field]")).filter(visible).length,
        document.querySelector(".task-editor-record code")?.textContent,
      ];
    })()`),
    [
      "What do you want to change?",
      "title,description,when,recurrence,priority,project,tags,energy,estimate",
      0,
      task.id,
    ],
    "Compact asks what to change and still shows the Task id",
  );
  await win.click("button", "Description");
  await win.find("textbox", "Description");
  assert.deepEqual(await focus(), [
    "description",
    "Ask the release team for sign-off.",
    true,
  ]);
  await win.fill("Description", "Keep my description draft");
  await win.click("button", "Title");
  await win.find("textbox", "Title");
  assert.deepEqual(await focus(), ["title", wideDraft, true]);
  assert.equal(await fieldValue("title"), wideDraft);
  assert.deepEqual(
    await win.evaluate(
      `Array.from(document.querySelectorAll(".task-editor [data-field]")).filter(node => node.getClientRects().length).map(node => node.dataset.field)`,
    ),
    ["title"],
    "Compact shows the chosen field alone",
  );
  await win.key("Escape");
  assert.deepEqual(
    await focus(),
    [null, "Title", true],
    "Back returns focus to the last field visited",
  );
  assert.equal(
    await fieldValue("description"),
    "Keep my description draft",
    "Back keeps the draft",
  );
  await win.click("button", "Priority");
  await win.click("radio", "P2");
  assert.equal(
    await win.evaluate(
      `document.querySelector('.task-editor [role="radio"][aria-checked="true"][data-priority]')?.dataset.priority`,
    ),
    "P2",
    "Compact Priority picker edits the draft",
  );
  await win.key("Escape");

  await controls("Compact dirty", {
    "Task actions": false,
    History: false,
  });
  await absent("Quick add", "button");
  await probeHistoryNavigation({
    win,
    home,
    mode: "compact",
    task: historyTask,
    draft: wideDraft,
    rows: [["8", "Created", null]],
    stats: [],
    content: createdContent,
    report,
  });
  assert.equal(await fieldValue("description"), "Keep my description draft");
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

  // A drilled field is shown alone, without the Task id record: All fields returns to the overview, where the record ends.
  await win.click("button", "All fields");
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
  await win.key("Escape");
  const otherTitle = "Review Team 2 release";
  const other = listed.map(object).find(({ title }) => title === otherTitle);
  assert.ok(other && typeof other.id === "string" && other.id !== task.id);
  const otherPath = `${path}/${other.id}`;
  await request(otherPath, "PATCH", {
    from_version: 1,
    changes: { description: "Accepted for the other Task" },
  });
  await request(
    otherPath,
    "PATCH",
    {
      from_version: 1,
      changes: { description: "Rejected for the other Task" },
    },
    409,
  );
  const otherWire = await request(`${otherPath}/history`);
  assert.ok(Array.isArray(otherWire));
  const otherRows = otherWire.map(object);
  assert.deepEqual(
    otherRows.map(({ seq, event, outcome, to_version }) => [
      seq,
      object(event).kind,
      outcome,
      to_version,
    ]),
    [
      [4, "TaskCreated", "committed", 1],
      [13, "TaskEdited", "committed", 2],
      [14, "TaskAttemptRejected", "rejected", null],
    ],
  );
  await win.click("button", `Open ${otherTitle}`);
  await absent("Task id copied");
  assert.equal(await fieldValue("title"), otherTitle);
  await absent("History entries", "list");
  await probeHistoryNavigation({
    win,
    home,
    mode: "compact",
    task: { id: other.id, title: otherTitle },
    rows: [
      [
        "14",
        "Edited",
        "Rejected attempt. The task changed before this attempt was saved.",
      ],
      ["13", "Edited", null],
      ["4", "Created", null],
    ],
    stats: [],
    content: [["13", "Description", '"Accepted for the other Task"']],
    reverts: ["13"],
    report,
  });
  await win.click("button", "History");
  await win.find("list", "History entries");
  await request(`${otherPath}?from_version=2`, "DELETE", undefined, 200);
  await win.find("StaticText", "The selected Task is no longer available.");
  await absent("History entries", "list");
  await absent(`Open ${otherTitle}`, "button");
  assert.equal(
    await win.evaluate('document.querySelector(".history-view") === null'),
    true,
  );
  report({ kind: "stock-history-task-retired", task: other.id, version: 2 });

  async function expandAndOpen() {
    await win.click("button", "Navigate tasks");
    await win.click("menuitem", "Expand window");
    await win.waitFor(
      async () =>
        (await win.evaluate(
          'document.querySelector(".todo-shell").dataset.layout',
        )) === "full",
      "Wide layout after native expansion",
    );
    await win.click("button", `Open ${title}`);
    await win.waitFor(
      async () =>
        (await win.evaluate(
          'document.querySelector(".task-editor .task-identity code")?.textContent',
        )) === task.id,
      "The selected Task's editor is mounted after expansion",
    );
  }

  await expandAndOpen();
  await win.capture(home, "m47-r2-wide-edit");

  async function captures(offset: 0 | 2, stage: string) {
    await details(`${stage}, at rest`, "P2");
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
    if (offset === 0)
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
      ["500", "500", "500"],
      "Reveal keys match the other key weights",
    );
    report({ kind: "m47-round2-geometry", stage, before, after, columns });
    await win.capture(home, taskDetailsCaptures[offset]);
    if (offset === 2) await win.click("button", "External id");
    await win.click("switch", "Reveal External id");
    await win.find("StaticText", externalId);
    if (offset === 2) {
      await win.key("Escape");
      await win.click("button", "Attachments");
    }
    await win.click("switch", "Reveal Release notes");
    await win.find("StaticText", target);
    await win.evaluate(`Array.from(document.querySelectorAll(".task-detail-attachments span"))
      .find(node => node.textContent === ${JSON.stringify(target)})
      ?.scrollIntoView({block:"end", inline:"nearest"}); true`);
    await expectControlRadius(
      win,
      `${stage}, revealed`,
      // Compact drills into Attachments alone, where the External id's switch is not drawn.
      stage === "Compact"
        ? ["Reveal Release notes"]
        : ["Reveal External id", "Reveal Release notes"],
      report,
      "Reveal Release notes",
    );
    const revealed = object(await win.evaluate(`(${revealColumns})()`));
    // Compact drills into one field at a time (the other rows are not drawn), so a shared value column is a Wide check.
    if (offset === 0)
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

  await win.click("button", "Back to tasks");
  await expandAndOpen();
  const twin = object(
    await request(path, "POST", {
      title,
      description: "Distinct witness identity",
    }),
  );
  assert.equal(typeof twin.id, "string");
  await win.fill("Search tasks", "witness identity");
  await win.waitFor(
    async () =>
      (await win.evaluate(
        `Array.from(document.querySelectorAll(".task-row .task-row-id-copy"), button => button.getAttribute("aria-label")).join(",")`,
      )) === `Copy Task id ${twin.id}`,
    "Only the other Task with the same title is in the filtered list",
  );
  await win.click("button", "Back to tasks");
  assert.equal(
    await win.evaluate("document.activeElement.textContent.trim()"),
    "Quick add",
    "A filtered Task returns focus to Add instead of a different Task with the same title",
  );
  report({
    kind: "stock-filtered-task-back",
    sameTitle: true,
    focus: "Quick add",
  });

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
    ["I15", "openHistory", "keyboard", "full"],
    ["I15", "openHistory", "keyboard", "compact"],
    ["I04", "viewSwitch", "keyboard", "full"],
    ["I04", "viewSwitch", "keyboard", "compact"],
    ["I09", "copyTaskId", "pointer", undefined],
    ["I08", "toggleMetadata", "pointer", undefined],
    ["I08", "openField", "pointer", "compact"],
    ["I08", "fieldBack", "keyboard", "compact"],
    ["I09", "editPriority", "pointer", "compact"],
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
