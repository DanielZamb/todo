import assert from "node:assert/strict";

const launch = "Prepare launch notes";
const storedWeekly = "Review the release metrics";
const KEYS = {
  Enter: [13, "\r"], Escape: [27], ArrowDown: [40], ArrowUp: [38],
  ArrowLeft: [37], ArrowRight: [39], Tab: [9], " ": [32, " "],
};

// One native appearance of the Round 3 journey. `side` is "before" (Round 2 plus the
// held read-only Series dialog) or "after" (the locked Series editor). The Before
// build has the stored-Series dialog only, so Create Series states are After only.
export async function captureRoundThree({
  side, compact, theme, page, signal, session, evaluate, find, click, fill, pause,
  report, selectorNode, shot, scene,
}) {
  const journey = scene.replace(/^round3-?/u, "") || "frames";
  const smoke = journey === "smoke";
  const after = side === "after";
  const ev = (method, args = {}) => page.command(method, args, signal);
  const press = async (name) => {
    const [code, text] = KEYS[name] ?? assert.fail(`Unknown key ${name}`);
    const fields = { key: name, code: name, windowsVirtualKeyCode: code };
    await ev("Input.dispatchKeyEvent", name === "Enter" || name === " " ? { ...fields, type: "keyDown", text } : { ...fields, type: "rawKeyDown" });
    await ev("Input.dispatchKeyEvent", { ...fields, type: "keyUp" });
  };
  const focusNode = async (selector) => ev("DOM.focus", { backendNodeId: await selectorNode(selector, selector) });
  const idle = () => ev("Input.dispatchMouseEvent", { type: "mouseMoved", x: 6, y: 2 });
  const active = () => evaluate(`(() => { const n = document.activeElement; return {
    tag: n.tagName.toLowerCase(), name: n.getAttribute("aria-label") || n.getAttribute("name") || n.textContent.trim().slice(0, 40),
    focusVisible: n.matches(":focus-visible") }; })()`);
  async function until(label, read, matches, ms = 4500) {
    const deadline = Date.now() + ms;
    let last;
    do {
      last = await read();
      if (matches(last)) return last;
      await pause(60);
    } while (Date.now() < deadline);
    assert.fail(`${label}: ${JSON.stringify(last)}`);
  }

  const dialogSelector = after ? ".series-dialog" : ".series-recurrence-dialog";
  const triggerSelector = '.series-recurrence-value [data-slot="dialog-trigger"]';
  const dialogOpen = () => evaluate(`document.querySelector(${JSON.stringify(dialogSelector)}) !== null`);

  async function openTask(title) {
    // A row the list has scrolled out of view is brought back before it is opened.
    await until(`The row ${title}`, () => evaluate(`(() => { const row = document.querySelector(${JSON.stringify(`.task-open[aria-label=${JSON.stringify(`Open ${title}`)}]`)});
      if (!row) return false; row.scrollIntoView({ block: "center" }); return true; })()`), Boolean);
    await click("button", `Open ${title}`);
    if (compact) await find("heading", "What do you want to change?");
    else await find("textbox", /^Title$/i);
    await idle();
  }
  async function closeTask() {
    await click("button", "Back to tasks");
    await find("button", `Open ${launch}`);
  }
  // Compact shows the Recurrence field alone; Wide has the row in the When panel.
  async function showRecurrence() {
    if (compact) await click("button", "Recurrence");
    await until("The Recurrence row", () => evaluate(`(() => { const node = document.querySelector(${JSON.stringify(triggerSelector)}); return Boolean(node && node.getClientRects().length); })()`), Boolean);
  }
  async function openDialog() {
    await focusNode(triggerSelector);
    await press("Enter");
    await until("Series dialog", dialogOpen, Boolean);
    await find("dialog", after ? /^(Create Series|Series recurrence)$/ : /^Series recurrence$/);
    // The Task details' own rules must not reach the dialog: it is mounted on the page.
    const mounted = await evaluate(`(() => { const dialog = document.querySelector(${JSON.stringify(dialogSelector)});
      return { insideDetails: dialog?.closest(".task-details") !== null, insideEditor: dialog?.closest(".task-editor") !== null, parent: dialog?.parentElement?.tagName ?? null }; })()`);
    report({ kind: "series-mount", side, compact, theme, ...mounted });
    if (after) {
      assert.equal(mounted.insideDetails, false, "The Series dialog is not inside the Task details");
      assert.equal(mounted.insideEditor, false, "The Series dialog is not inside the editor");
    }
    await idle();
  }
  async function closeDialog() {
    await press("Escape");
    await until("Series dialog closed", async () => !(await dialogOpen()), Boolean);
    if (after) {
      const focus = await until("Focus back on Recurrence", active, ({ name }) => name === "Recurrence");
      report({ kind: "series-focus-return", compact, focus });
    }
  }

  function measureDialog() {
    const q = (selector) => document.querySelector(selector);
    const box = (node) => {
      if (!node || !node.getClientRects().length) return null;
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10 };
    };
    const type = (node) => {
      if (!node) return null;
      const style = getComputedStyle(node);
      return { fontSize: style.fontSize, lineHeight: style.lineHeight, fontWeight: style.fontWeight, color: style.color };
    };
    const dialog = q(".series-dialog, .series-recurrence-dialog");
    const radios = [...document.querySelectorAll('.preset-cards [role="radio"]')];
    const cell = q(".rhythm-grid i");
    return {
      dialog: box(dialog), view: { width: innerWidth, height: innerHeight },
      title: { box: box(q('[data-slot="dialog-title"]')), type: type(q('[data-slot="dialog-title"]')), text: q('[data-slot="dialog-title"]')?.textContent ?? null },
      description: q('[data-slot="dialog-description"]')?.textContent ?? null,
      cards: radios.map((node) => ({ name: node.textContent.trim(), checked: node.getAttribute("aria-checked"), box: box(node), disabled: node.disabled || node.getAttribute("aria-disabled") === "true" })),
      glyph: box(q(".preset-glyph")),
      days: [...document.querySelectorAll(".weekdays [data-slot=toggle]")].map((node) => ({ name: node.getAttribute("aria-label"), pressed: node.getAttribute("aria-pressed"), box: box(node) })),
      starts: { box: box(q(".series-start")), text: q(".series-start")?.textContent.trim() ?? null },
      controls: box(q(".series-controls")), side: box(q(".series-side")),
      rhythm: { box: box(q(".rhythm")), meaning: q(".rhythm-meaning")?.textContent ?? null, meaningType: type(q(".rhythm-meaning")),
        stats: [...document.querySelectorAll(".rhythm-stats > div")].map((node) => ({ label: node.querySelector("dt")?.textContent, value: node.querySelector("dd")?.textContent, valueType: type(node.querySelector("dd")), tone: node.getAttribute("data-tone") })),
        grid: box(q(".rhythm-grid")), cell: box(cell), ribbons: box(q(".month-ribbons")), ribbonCount: document.querySelectorAll(".month-ribbons > li").length,
        skipped: document.querySelectorAll(".month-ribbons > li[data-skipped]").length,
        next: [...document.querySelectorAll(".rhythm-next li")].map((node) => node.textContent.trim()), nextBox: box(q(".rhythm-next")) },
      rule: { label: q(".rule-preview .quiet")?.textContent ?? null, code: q(".rule-preview code")?.textContent ?? null, box: box(q(".rule-preview")) },
      footer: { box: box(q(".series-footer")), buttons: [...document.querySelectorAll(".series-footer button")].map((node) => ({ name: node.textContent.trim(), disabled: node.getAttribute("aria-disabled") === "true", box: box(node) })) },
      depends: q(".series-depends") ? { text: q(".series-depends")?.textContent.trim(), add: { disabled: q(".series-depends button")?.getAttribute("aria-disabled"), title: q(".series-depends button")?.getAttribute("title") } } : null,
      scroll: dialog ? { scrollTop: dialog.scrollTop, scrollHeight: dialog.scrollHeight, clientHeight: dialog.clientHeight } : null,
      overflowX: document.documentElement.scrollWidth > innerWidth,
    };
  }
  const measure = async (state) => report({ kind: "series-dialog", side, state, layout: compact ? "compact" : "wide", theme, ...(await evaluate(`(${measureDialog})()`)) });
  async function frame(state, { rhythm = true } = {}) {
    await measure(state);
    await shot("series", state, false);
    if (compact && rhythm && after) {
      await evaluate(`document.querySelector(".rhythm")?.scrollIntoView({ block: "start" }); true`);
      await idle();
      await measure(`${state}-rhythm`);
      await shot("series", `${state}-rhythm`, false);
      await evaluate(`document.querySelector(${JSON.stringify(dialogSelector)})?.scrollTo({ top: 0 }); true`);
    }
  }
  const setNumber = (selector, value) => evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(String(value))});
    input.dispatchEvent(new Event("input", { bubbles: true })); input.focus(); return input.value; })()`);
  const setSelect = (label, value) => evaluate(`(() => { const select = document.querySelector(${JSON.stringify(`select[aria-label=${JSON.stringify(label)}]`)});
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(String(value))});
    select.dispatchEvent(new Event("change", { bubbles: true })); return select.value; })()`);
  const sentence = () => evaluate(`document.querySelector(".rhythm-meaning")?.textContent ?? null`);

  // ---- The Compact overview scrolled to its Task id record (round 2's evidence gap). ----
  async function overviewRecord() {
    await openTask(launch);
    if (compact) {
      await evaluate(`document.querySelector(".task-editor-record").scrollIntoView({ block: "end" }); true`);
      await idle();
      const record = await evaluate(`(() => {
        const node = document.querySelector(".task-editor-record");
        const last = [...document.querySelectorAll(".task-editor-ask-option")].at(-1);
        const rect = node.getBoundingClientRect();
        const body = document.querySelector(".task-editor-body");
        return { marginTop: getComputedStyle(node).marginTop, gapToLastOption: last ? Math.round((rect.top - last.getBoundingClientRect().bottom) * 10) / 10 : null,
          box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, code: node.querySelector("code")?.textContent ?? null,
          scrolled: body ? { scrollTop: body.scrollTop, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight } : null,
          copy: node.querySelector("button") ? [node.querySelector("button").getBoundingClientRect().width, node.querySelector("button").getBoundingClientRect().height] : null };
      })()`);
      report({ kind: "overview-record", side, theme, ...record });
      assert.equal(record.marginTop, "24px", "The Compact record sits 24px below the options (c16 shell.css:5345)");
      await shot("editor", "overview-record", true);
    }
    await closeTask();
  }

  // ---- The Recurrence row in the Details: one line, no overlap (a held-line defect). ----
  async function recurrenceRow(label) {
    const row = await evaluate(`(() => {
      const trigger = document.querySelector(${JSON.stringify(triggerSelector)});
      const value = trigger?.closest(".series-recurrence-value");
      const field = value?.closest("[data-field]");
      const box = (node) => { if (!node || !node.getClientRects().length) return null; const { x, y, width, height } = node.getBoundingClientRect(); return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10, right: Math.round((x + width) * 10) / 10, bottom: Math.round((y + height) * 10) / 10 }; };
      const dt = field?.querySelector("dt");
      const summary = value?.querySelector(".series-recurrence-summary");
      // Text rectangles: a label squeezed to a few pixels still draws its text, over its neighbour.
      const text = (node) => { if (!node) return null; const range = document.createRange(); range.selectNodeContents(node); return box({ getClientRects: () => range.getClientRects(), getBoundingClientRect: () => range.getBoundingClientRect() }); };
      const overlap = (a, b) => Boolean(a && b && a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom && b.y < a.bottom);
      const parts = [box(dt), box(summary), box(trigger)];
      const texts = [text(dt), text(summary), text(trigger)];
      return { label: dt?.textContent ?? null, summary: summary?.textContent ?? null, action: trigger?.textContent.trim() ?? null,
        boxes: { dt: parts[0], summary: parts[1], action: parts[2] }, texts: { dt: texts[0], summary: texts[1], action: texts[2] },
        labelOverflow: dt ? dt.scrollWidth - dt.clientWidth : null,
        overlaps: { labelSummary: overlap(parts[0], parts[1]) || overlap(texts[0], texts[1]), summaryAction: overlap(parts[1], parts[2]) || overlap(texts[1], texts[2]), labelAction: overlap(parts[0], parts[2]) || overlap(texts[0], texts[2]) } };
    })()`);
    report({ kind: "recurrence-row", side, compact, theme, state: label, ...row });
    return row;
  }

  // ---- Stored Series: the held read-only dialog before, the locked editor after. ----
  async function storedDialog(title, state, expect) {
    await openTask(title);
    await showRecurrence();
    const row = await recurrenceRow(state);
    if (after) {
      assert.ok(Object.values(row.overlaps).every((value) => value === false), `The Recurrence row does not overlap itself: ${JSON.stringify(row.overlaps)}`);
      assert.equal(row.action, "Edit Series…");
    }
    await shot("editor", `recurrence-${state}`, false);
    await openDialog();
    await frame(`stored-${state}`);
    if (after) {
      const geometry = await measureNow();
      assert.equal(geometry.title.text, "Series recurrence");
      assert.equal(geometry.cards.filter(({ checked }) => checked === "true").length, 1);
      assert.ok(geometry.footer.buttons.some(({ name }) => name === "Skip Occurrence"), "A stored Series offers Skip Occurrence");
      assert.ok(geometry.footer.buttons.some(({ name }) => name === "Save Series"));
      assert.equal(geometry.depends, null, "No Depends on row on a stored Series");
      assert.ok(!(await evaluate(`document.body.innerText.includes("Detach")`)), "No detach button");
      if (state === "weekly") await ring("Skip Occurrence", ".series-footer [data-slot=button]:not([data-variant=solid])");
      expect?.(geometry);
    }
    await closeDialog();
    await closeTask();
  }
  const checked = (geometry) => geometry.cards.find(({ checked }) => checked === "true")?.name;
  const pressedDays = (geometry) => geometry.days.filter(({ pressed }) => pressed === "true").map(({ name }) => name);
  const storedStates = [
    ["Review the release metrics", "weekly", (g) => {
      assert.equal(checked(g), "Weekly on chosen days");
      assert.deepEqual(pressedDays(g), ["Mon", "Wed", "Fri", "Sun"]);
      assert.equal(g.rule.code, "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU");
    }],
    ["Daily standup notes", "daily", (g) => {
      assert.equal(checked(g), "Daily");
      assert.equal(g.rhythm.meaning, "Every day, weekends included.");
      assert.deepEqual(g.rhythm.stats.map(({ value }) => value), ["82", "7"]);
    }],
    ["Weekday inbox sweep", "weekdays", (g) => {
      assert.equal(checked(g), "Weekdays");
      assert.equal(g.rhythm.meaning, "Monday to Friday. Weekends stay free.");
      assert.deepEqual(g.rhythm.stats.map(({ value }) => value), ["58", "5"]);
    }],
    ["Month-end close", "monthly-date", (g) => {
      assert.equal(checked(g), "Monthly by date");
      assert.equal(g.rhythm.meaning, "The 31st of each month, when the month has one.");
      assert.deepEqual(g.rhythm.stats.map(({ value }) => value), ["7", "5"]);
      assert.equal(g.rhythm.stats[1].tone, "warn");
    }],
    ["Last Friday retro", "monthly-position", (g) => {
      assert.equal(checked(g), "Monthly by position");
      assert.equal(g.rhythm.meaning, "The last Fri of each month. The date moves.");
      assert.deepEqual(g.rhythm.stats.map(({ value }) => value), ["12", "0"]);
    }],
    ["Trial run", "custom", (g) => {
      assert.equal(checked(g), "Custom rule");
      assert.ok(g.cards.every(({ disabled }) => disabled), "A custom rule's cards are read only");
      assert.equal(g.rule.label, "RFC 5545 · Read only");
      assert.equal(g.rule.code, "FREQ=DAILY;COUNT=5");
      assert.ok(g.footer.buttons.find(({ name }) => name === "Save Series").disabled, "Save Series is disabled for a custom rule");
      assert.ok(!g.footer.buttons.find(({ name }) => name === "Skip Occurrence").disabled, "Skip Occurrence stays");
    }],
  ];

  // ---- Create Series: the five locked patterns on a Task with no Series. ----
  const measureNow = () => evaluate(`(${measureDialog})()`);
  async function pickStart(day) {
    await focusNode(".series-start");
    await press("Enter");
    const cells = `[data-slot="popover-content"] [data-slot="calendar-day"]`;
    const offered = await until("Calendar", () => evaluate(`[...document.querySelectorAll(${JSON.stringify(cells)})].map((node) => node.getAttribute("data-value"))`), (values) => values.length > 0);
    if (journey === "frames") await shot("series", "starts-open", false);
    const target = offered.find((value) => value.endsWith(`-${String(day).padStart(2, "0")}`));
    report({ kind: "start-pick", day, offered: offered.length, target: target ?? null });
    assert.ok(target, `The calendar offers the ${day}th`);
    await evaluate(`document.querySelector(${JSON.stringify(`${cells}[data-value="${target}"]`)}).setAttribute("data-r3-pick", ""); true`);
    await focusNode("[data-r3-pick]");
    if (journey === "frames") {
      await ring("Calendar day", "[data-r3-pick]");
      await ring("Previous month", '.series-start-calendar [data-slot="calendar-previous"]');
      await ring("Next month", '.series-start-calendar [data-slot="calendar-next"]');
      await focusNode("[data-r3-pick]");
    }
    await press("Enter");
    await until("Start picked", () => evaluate(`document.querySelector(".series-start")?.textContent.trim() ?? null`), (text) => /November 18/.test(text ?? ""));
    await idle();
  }
  // Candidate 16's focus rule (index.css:215-228 at 1a4448eb): a 2px solid --ring outline at a 2px offset
  // on a button, input, select and [role=radio] (and on a Days toggle). A control that has a border of its
  // own in c16 (a Button, the input, a select, a calendar day) also turns that edge to the ring colour,
  // here an inset 1px shadow in the ring colour; a card and a toggle keep their own edge. Asserted on the
  // computed style of the focused control, against the colour `--ring` resolves to.
  async function ring(label, selector, shape = "edge") {
    const result = await evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) return null;
      node.focus({ focusVisible: true });
      const probe = document.createElement("span"); probe.style.color = "var(--ring)"; document.body.append(probe);
      const ringColor = getComputedStyle(probe).color; probe.remove();
      const style = getComputedStyle(node);
      return { focused: document.activeElement === node, visible: node.matches(":focus-visible"), ringColor, boxShadow: style.boxShadow, outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset, outlineColor: style.outlineColor };
    })()`);
    assert.ok(result, `Missing ${label}: ${selector}`);
    report({ kind: "focus-ring", label, selector, compact, shape, ...result });
    assert.equal(result.focused && result.visible, true, `${label} takes keyboard focus`);
    assert.equal(result.outlineStyle, "solid", `${label} is outlined`);
    assert.equal(result.outlineWidth, "2px", `${label} outline width`);
    assert.equal(result.outlineOffset, "2px", `${label} outline offset`);
    assert.equal(result.outlineColor, result.ringColor, `${label} outline is the --ring colour`);
    if (shape === "edge") assert.ok(/inset/u.test(result.boxShadow) && result.boxShadow.includes(result.ringColor), `${label} turns its edge to the ring colour: ${result.boxShadow}`);
    else assert.ok(!result.boxShadow.includes(result.ringColor), `${label} keeps its own edge: ${result.boxShadow}`);
    return result;
  }

  async function createStates() {
    await openTask(launch);
    await showRecurrence();
    await openDialog();
    assert.equal((await measureNow()).title.text, "Create Series");
    await frame("create-daily");
    await pickStart(18);
    await frame("create-daily-nov18", { rhythm: false });
    await click("radio", "Weekly on chosen days");
    await click("button", "Wed");
    await click("button", "Fri");
    assert.equal(await sentence(), "3 days a week, 4 free.");
    await frame("create-weekly");
    if (!smoke) {
      await ring("pattern card (selected)", '.preset-cards [role="radio"][aria-checked="true"]', "plain");
      await ring("pattern card", '.preset-cards [role="radio"][aria-checked="false"]', "plain");
      await shot("series", "focus-card", false);
      await ring("Days toggle", ".weekdays [data-slot=toggle]", "plain");
      await shot("series", "focus-toggle", false);
      await ring("Starts", ".series-start");
      await ring("Add…", '.series-depends [data-slot="button"]');
      await ring("Create Series", ".series-footer [data-variant=solid]");
      await shot("series", "focus-create", false);
      await ring("Close", '.series-dialog [data-slot="dialog-close"]');
    }
    if (smoke) {
      await closeDialog();
      await closeTask();
      return;
    }
    await click("radio", "Weekdays");
    assert.equal(await sentence(), "Monday to Friday. Weekends stay free.");
    await frame("create-weekdays");
    await click("radio", "Monthly by date");
    await setNumber(".series-day-of-month input", 31);
    await until("The 31st rhythm", sentence, (text) => text === "The 31st of each month, when the month has one.");
    await ring("Day of month", ".series-day-of-month input");
    await frame("create-monthly-date");
    await click("radio", "Monthly by position");
    await setSelect("Position in month", -1);
    await setSelect("Day of week", "FR");
    await until("The last Friday rhythm", sentence, (text) => text === "The last Fri of each month. The date moves.");
    await ring("Position in month", '.series-select select[aria-label="Position in month"]');
    await ring("Day of week", '.series-select select[aria-label="Day of week"]');
    await frame("create-monthly-position");
    await closeDialog();
    await closeTask();
  }

  // ---- Write journeys (After only, a fresh Store each). ----
  async function typeDraftTitle(text) {
    if (compact) await click("button", "Title");
    await fill("textbox", /^Title$/i, text);
    if (compact) await press("Escape");
    await until("Unsaved footer", () => evaluate(`document.querySelector(".task-editor-state")?.textContent ?? null`), (state) => state === "Unsaved changes · ⌘S");
  }
  const footerText = () => evaluate(`document.querySelector(".task-editor-state")?.textContent ?? null`);
  const editorId = () => evaluate(`document.querySelector(".task-editor-record code")?.textContent ?? null`);
  const titleValue = () => evaluate(`document.querySelector(".task-editor [name=title]")?.value ?? null`);
  const announced = (text) => until(`Announced ${text}`, () => evaluate(`[...document.querySelectorAll('[role="status"]')].map((node) => node.textContent)`), (list) => list.includes(text));
  // session.history(id) reads GET /profiles/:p/tasks/:id/history, the Task's own History
  // route. Its entries are the ones the Store files under that Task (candidate 15
  // store/history-reads.ts:13-55): the Task's own events and also events of other Tasks that
  // name it, as the creation of a Task with a dependency on it. `own` tells them apart.
  const subject = (entry) => entry.event?.task?.id ?? entry.event?.after?.id ?? entry.event?.before?.id ?? entry.event?.task_id ?? null;
  const brief = (entries, id) => entries.map((entry) => ({ outcome: entry.outcome, kind: entry.event?.kind ?? null, own: subject(entry) === id, names: JSON.stringify(entry.event ?? {}).includes(id), from: entry.from_version ?? null, to: entry.to_version ?? null, reason: entry.reason ?? null }));
  const ownSteps = (entries, id) => entries.filter((entry) => entry.outcome === "committed" && subject(entry) === id).map((entry) => `${entry.event.kind} ${entry.from_version ?? "none"}>${entry.to_version}`);

  async function writeCreate() {
    const original = (await session.tasksNamed(launch))[0];
    await openTask(launch);
    const originalId = await until("Editor id", editorId, Boolean);
    assert.equal(originalId, original.id);
    await typeDraftTitle("Weekly launch notes");
    await showRecurrence();
    await openDialog();
    await click("radio", "Weekly on chosen days");
    await click("button", "Wed");
    await click("button", "Fri");
    assert.equal(await sentence(), "3 days a week, 4 free.");
    await shot("series", "journey-create-ready", false);
    await click("button", "Create Series");
    await until("Dialog closed after Create", async () => !(await dialogOpen()), Boolean);
    // The editor opens the Task Create Series made, as candidates 15 and 16 do.
    await until("The created Task is open", editorId, (id) => id !== null && id !== originalId);
    const createdId = await editorId();
    await announced("Series created");
    assert.equal(await titleValue(), "Weekly launch notes");
    report({ kind: "journey-create-ui", compact, createdId, originalId, footer: await footerText() });
    await shot("editor", "journey-create-opened", false);
    const made = await session.showTask(createdId);
    const kept = await session.showTask(originalId);
    const history = await session.history(createdId);
    report({ kind: "journey-create-public", compact,
      created: { id: made.id, title: made.title, version: made.row_version ?? made.version, occurrence: made.occurrence ?? null, scheduled_at: made.scheduled_at ?? null, priority: made.priority, energy: made.energy },
      original: { id: kept.id, title: kept.title, version: kept.row_version ?? kept.version, occurrence: kept.occurrence ?? null },
      history: brief(history, createdId), originalHistory: brief(await session.history(originalId), originalId) });
    assert.equal(made.title, "Weekly launch notes");
    assert.ok(made.occurrence, "The created Task is in a Series");
    assert.equal(kept.title, launch, "The Task being edited keeps its saved title");
    assert.equal(kept.occurrence ?? null, null, "The Task being edited stays out of the Series");
    assert.deepEqual(ownSteps(history, createdId), ["TaskCreated none>1"], "Create Series files one TaskCreated for the new Task");
    // The Task being left keeps its draft, parked.
    await closeTask();
    await openTask(launch);
    assert.equal(await editorId(), originalId);
    assert.equal(await footerText(), "Unsaved changes · ⌘S", "The Task left behind keeps its draft");
    assert.equal(await titleValue(), "Weekly launch notes");
  }

  async function writeSave() {
    await openTask(storedWeekly);
    const id = await until("Editor id", editorId, Boolean);
    const before = await session.showTask(id);
    await typeDraftTitle("Review the release metrics, weekly");
    await showRecurrence();
    await openDialog();
    await click("button", "Tue");
    assert.equal(await sentence(), "5 days a week, 2 free.");
    await shot("series", "journey-save-ready", false);
    await click("button", "Save Series");
    await until("Dialog closed after Save", async () => !(await dialogOpen()), Boolean);
    await announced("Series saved");
    await until("Saved footer", footerText, (text) => text === `Saved · Version ${(before.row_version ?? before.version) + 1}`);
    const after = await session.showTask(id);
    const history = await session.history(id);
    report({ kind: "journey-save-public", compact, before: { version: before.row_version ?? before.version, title: before.title }, after: { version: after.row_version ?? after.version, title: after.title, occurrence: after.occurrence ?? null }, history: brief(history, id) });
    assert.equal(after.title, "Review the release metrics, weekly", "The field draft went with the Series");
    assert.equal((after.row_version ?? after.version), (before.row_version ?? before.version) + 1);
    assert.deepEqual(ownSteps(history, id), ["TaskCreated none>1", "TaskEdited 1>2"], "Save Series files one TaskEdited");
    // The new rule reads back in the dialog.
    await showRecurrence();
    await openDialog();
    const geometry = await measureNow();
    assert.deepEqual(pressedDays(geometry), ["Mon", "Tue", "Wed", "Fri", "Sun"]);
    assert.equal(geometry.rule.code, "FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU");
    await shot("series", "journey-save-reopened", false);
    await closeDialog();
  }

  async function writeSkip() {
    await openTask(storedWeekly);
    const id = await until("Editor id", editorId, Boolean);
    const before = await session.showTask(id);
    const was = before.row_version ?? before.version;
    assert.equal(before.status, "open");
    assert.ok(before.occurrence, "The stored weekly Task is an Occurrence");
    await showRecurrence();
    await openDialog();
    await shot("series", "journey-skip-ready", false);
    await click("button", "Skip Occurrence");
    await until("Dialog closed after Skip", async () => !(await dialogOpen()), Boolean);
    await announced("Occurrence skipped");
    // Candidate 15 renderer.tsx:1299-1303 rebases the editor on the Skip reply: the editor stays
    // on the Task that was skipped, it does not open its successor.
    assert.equal(await editorId(), id, "The editor stays on the skipped Task");
    const footer = await footerText();
    const after = await session.showTask(id);
    const history = await session.history(id);
    // The M5-4 Scenario http-m54-series-occurrences: Skip cancels this Occurrence's Task (same
    // occurrence, Version + 1) and the next Occurrence is a new open Task of the same Series.
    const successors = (await session.tasksNamed(before.title)).filter((task) => task.id !== id && task.occurrence?.series_id === before.occurrence.series_id);
    const next = successors[0];
    report({ kind: "journey-skip-public", compact, footer,
      before: { version: was, status: before.status, occurrence: before.occurrence, scheduled_at: before.scheduled_at ?? null },
      after: { version: after.row_version ?? after.version, status: after.status, occurrence: after.occurrence ?? null, scheduled_at: after.scheduled_at ?? null },
      successors: successors.map((task) => ({ id: task.id, version: task.row_version ?? task.version, status: task.status, occurrence: task.occurrence ?? null, scheduled_at: task.scheduled_at ?? null, created_at: task.created_at })),
      history: brief(history, id), successorHistory: next ? brief(await session.history(next.id), next.id) : null });
    assert.equal((after.row_version ?? after.version), was + 1);
    assert.equal(after.status, "cancelled");
    assert.deepEqual(after.occurrence, before.occurrence, "The cancelled Task keeps its Occurrence");
    assert.deepEqual(ownSteps(history, id), ["TaskCreated none>1", `TaskCancelled ${was}>${was + 1}`], "Skip files one TaskCancelled");
    assert.equal(successors.length, 1, "Exactly one successor Task");
    assert.equal(next.status, "open");
    assert.equal(next.row_version ?? next.version, 1);
    assert.equal(next.occurrence.series_id, before.occurrence.series_id);
    assert.equal(next.occurrence.date, "2026-11-25", "Monday's Occurrence is followed by Wednesday's");
    assert.deepEqual(next.scheduled_at, { kind: "date", date: "2026-11-25" });
    await shot("editor", "journey-skip-after", false);
  }
  // A refusal that names the latest accepted Task blocks every write of a draft until the person has
  // seen it (decisions.md 02:22, the L3): nothing resends a stale draft. The draft is kept, Save and
  // Skip are aria-disabled with the reason, and Review conflict loads the latest into a read-only
  // comparison. The way on is the explicit "Start from Version N" (the L3, 03:11): it loads the latest
  // accepted rule and fields into the form as the new base, keeps the earlier draft on screen read only
  // and sends nothing; Save is then an ordinary Save against Version N and a second conflict repeats the
  // flow. The Conflict resolution view that resolves overlaps field by field is P1 6886134b.
  const near = (value, target) => Math.abs(Number(value) - target) < 0.02;
  const historyLength = async (id) => (await session.history(id)).length;
  const rejections = async (id) => (await session.history(id)).filter((entry) => entry.outcome === "rejected" && entry.event?.kind === "TaskAttemptRejected").length;
  const refusedNote = (version) => `Version ${version} was accepted since you opened this Task. Your changes are kept and not sent. Review the conflict first.`;
  const reviewedNote = (version) => `Version ${version} was accepted since you opened this Task. Your changes are kept and not sent. Start from Version ${version} to apply your changes again.`;
  const buttonState = (root, prefix) => `(() => { const node = [...document.querySelectorAll(${JSON.stringify(`${root} button`)})].find((button) => button.textContent.trim().startsWith(${JSON.stringify(prefix)}));
    return node ? { aria: node.getAttribute("aria-disabled"), describedby: node.getAttribute("aria-describedby"), disabledAttr: node.disabled, blocked: node.hasAttribute("data-blocked"), solid: node.getAttribute("data-variant") === "solid", opacity: getComputedStyle(node).opacity } : null; })()`;
  // Where the conflict's actions are, in the window the person sees: no scrolling is needed when the whole
  // row is between 0 and the window's height.
  const placement = (selector) => `(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) return null; const box = node.getBoundingClientRect();
    return { top: Math.round(box.top * 10) / 10, bottom: Math.round(box.bottom * 10) / 10, windowHeight: innerHeight, visible: box.top >= 0 && box.bottom <= innerHeight }; })()`;

  async function writeConflict() {
    await openTask(storedWeekly);
    const id = await until("Editor id", editorId, Boolean);
    const before = await session.showTask(id);
    const v1 = before.row_version ?? before.version;
    await typeDraftTitle("Reviewed metrics");
    await showRecurrence();
    await openDialog();
    await click("button", "Tue");
    // A competing edit through the public API takes the next Version.
    await session.patchTask(storedWeekly, { description: "Changed elsewhere." });
    const competing = await session.showTask(id);
    const v2 = competing.row_version ?? competing.version;
    assert.equal(v2, v1 + 1);
    await click("button", "Save Series");
    const alert = await until("A refusal is shown in the dialog", () => evaluate(`document.querySelector("#series-conflict-reason")?.textContent ?? null`), Boolean);
    const state = async () => { await pause(250); return evaluate(`(() => {
      const dialog = document.querySelector(".series-dialog");
      return { dialogOpen: dialog !== null,
        pressed: [...document.querySelectorAll(".weekdays [data-slot=toggle]")].filter((node) => node.getAttribute("aria-pressed") === "true").map((node) => node.getAttribute("aria-label")),
        title: document.querySelector(".task-editor [name=title]")?.value ?? null,
        note: document.querySelector("#series-conflict-reason")?.textContent ?? null,
        block: document.querySelector(".series-conflict-block") !== null,
        comparison: document.querySelector(".series-conflict-block .conflict-rows")?.textContent ?? null,
        fieldRows: [...document.querySelectorAll(".series-conflict-block .conflict-field")].map((node) => node.getAttribute("data-field")),
        reference: document.querySelector(".series-conflict-block[data-started]")?.textContent ?? null,
        save: ${buttonState(".series-footer", "Save Series")}, skip: ${buttonState(".series-footer", "Skip Occurrence")},
        review: ${buttonState(".series-conflict-actions", "Review conflict")}, start: ${buttonState(".series-conflict-actions", "Start from Version")},
        actions: ${placement(".series-conflict-actions")}, scrollTop: dialog?.scrollTop ?? null,
        focused: document.activeElement?.textContent?.trim().slice(0, 40) ?? null,
        sentence: document.querySelector(".rhythm-meaning")?.textContent ?? null }; })()`); };
    const refused = await state();
    report({ kind: "journey-conflict-refused", compact, alert, ...refused });
    assert.equal(refused.dialogOpen, true, "The dialog stays open on a refusal");
    assert.deepEqual(refused.pressed, ["Mon", "Tue", "Wed", "Fri", "Sun"], "The rule draft is kept");
    assert.equal(refused.title, "Reviewed metrics", "The field draft is kept");
    assert.equal(refused.sentence, "5 days a week, 2 free.");
    assert.equal(alert, refusedNote(v2), "The refused note is the L3's copy, with the Version from the data");
    assert.equal(refused.save?.aria, "true", "Save Series is not available on a conflict");
    assert.equal(refused.skip?.aria, "true", "Skip Occurrence is not available on a conflict");
    assert.equal(refused.save?.describedby, "series-conflict-reason");
    assert.ok(refused.review && !refused.review.aria, "Review conflict is offered, in the conflict block");
    assert.equal(refused.start, null, "Start from Version N waits for the review");
    assert.equal(refused.comparison, null, "The comparison waits for the review");
    assert.equal(refused.save?.disabledAttr, false, "Save Series stays focusable");
    assert.ok(near(refused.save?.opacity, 0.6), "A refused Save Series is the dimmed primary");
    assert.ok(refused.actions?.visible, `The conflict's actions are on the screen without scrolling (top ${refused.actions?.top}, bottom ${refused.actions?.bottom}, window ${refused.actions?.windowHeight})`);
    await shot("series", "journey-conflict-refused", false);
    // Pressing Save Series or Skip Occurrence sends nothing: the History does not grow.
    const rejected = await historyLength(id);
    await click("button", "Save Series");
    await click("button", "Skip Occurrence");
    await pause(300);
    assert.equal(await historyLength(id), rejected, "Pressing a blocked Save or Skip writes nothing");
    assert.equal(await dialogOpen(), true);
    // Review conflict: the rule and each field Save would carry, against the latest accepted, read only.
    await click("button", "Review conflict");
    const comparison = await until("The comparison", () => evaluate(`document.querySelector(".series-conflict-block .conflict-rows")?.textContent ?? null`), Boolean);
    const reviewed = await state();
    report({ kind: "journey-conflict-reviewed", compact, comparison: reviewed.comparison, note: reviewed.note, fieldRows: reviewed.fieldRows, save: reviewed.save, skip: reviewed.skip, review: reviewed.review, start: reviewed.start, actions: reviewed.actions, pressed: reviewed.pressed, title: reviewed.title });
    assert.ok(comparison.includes("Your rule") && comparison.includes(`Latest accepted · Version ${v2}`), comparison);
    assert.ok(comparison.includes("FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU") && comparison.includes("FREQ=WEEKLY;BYDAY=MO,WE,FR,SU"), comparison);
    assert.deepEqual(reviewed.fieldRows, ["title"], "One row for each field Save would carry: the title, not the description the other writer changed");
    assert.ok(comparison.includes("Reviewed metrics") && comparison.includes(storedWeekly), comparison);
    assert.equal(reviewed.note, reviewedNote(v2), "The reviewed note names the next step");
    assert.equal(reviewed.review, null, "Review conflict is gone once reviewed");
    assert.ok(reviewed.start && !reviewed.start.aria, "Start from Version N is offered once reviewed");
    assert.equal(reviewed.save?.aria, "true", "Save Series stays unavailable after the review");
    assert.deepEqual(reviewed.pressed, ["Mon", "Tue", "Wed", "Fri", "Sun"], "The draft is still there after the review");
    await shot("series", "journey-conflict-reviewed", false);
    await click("button", "Save Series");
    await pause(300);
    assert.equal(await historyLength(id), rejected, "Save Series after the review still writes nothing");
    // Start from Version N: the latest accepted rule and fields become the form, the earlier draft stays as a read-only reference, and nothing is sent.
    await click("button", `Start from Version ${v2}`);
    const started = await until("The started state", state, (now) => now.reference !== null);
    report({ kind: "journey-conflict-started", compact, reference: started.reference, pressed: started.pressed, title: started.title, save: started.save, skip: started.skip, actions: started.actions, note: started.note });
    assert.equal(await historyLength(id), rejected, "Start from Version N sends nothing");
    assert.equal(started.note, null, "The conflict note is gone");
    assert.equal(started.review, null);
    assert.equal(started.start, null);
    assert.deepEqual(started.pressed, ["Mon", "Wed", "Fri", "Sun"], "The dialog holds the latest accepted rule: nothing of the stale draft is carried");
    assert.equal(started.title, storedWeekly, "The form holds the latest accepted title");
    assert.ok(started.reference.includes(`Started from Version ${v2}`) && started.reference.includes("Your earlier rule") && started.reference.includes("FREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU") && started.reference.includes("Reviewed metrics"), started.reference);
    assert.equal(started.save?.aria, "true", "Save Series waits for a change: a bare Save never sends a no-op");
    assert.equal(started.skip?.aria, null, "Skip Occurrence is available again, against Version N");
    await shot("series", "journey-conflict-started", false);
    await click("button", "Save Series");
    await pause(300);
    assert.equal(await historyLength(id), rejected, "A bare Save Series after Start sends nothing");
    // A second competing edit lands before the re-applied Save: the whole flow repeats from the new Version.
    await session.patchTask(storedWeekly, { description: "Changed again." });
    const third = await session.showTask(id);
    const v3 = third.row_version ?? third.version;
    assert.equal(v3, v2 + 1);
    await click("button", "Tue");
    assert.equal((await state()).save?.aria, null, "Save Series is enabled once the form differs from Version N");
    await click("button", "Save Series");
    const second = await until("A second refusal", () => evaluate(`document.querySelector("#series-conflict-reason")?.textContent ?? null`), Boolean);
    assert.equal(second, refusedNote(v3), "The second conflict names Version N from the data");
    const again = await state();
    assert.ok(again.review && !again.review.aria, "Review conflict is offered again");
    assert.equal(again.reference, null, "The earlier reference gives way to the new conflict");
    assert.equal(again.save?.aria, "true");
    assert.equal(await rejections(id), 2, "Two refusals are in the History");
    await click("button", "Review conflict");
    await until("The second comparison", () => evaluate(`document.querySelector(".series-conflict-block .conflict-rows")?.textContent ?? null`), Boolean);
    assert.equal((await state()).note, reviewedNote(v3));
    await click("button", `Start from Version ${v3}`);
    const restarted = await until("The second started state", state, (now) => now.reference !== null);
    assert.ok(restarted.reference.includes(`Started from Version ${v3}`), restarted.reference);
    assert.deepEqual(restarted.pressed, ["Mon", "Wed", "Fri", "Sun"]);
    assert.equal(restarted.save?.aria, "true");
    await click("button", "Tue");
    await click("button", "Save Series");
    await until("Dialog closed after the re-applied Save", async () => !(await dialogOpen()), Boolean);
    await announced("Series saved");
    const after = await session.showTask(id);
    const history = await session.history(id);
    report({ kind: "journey-conflict-public", compact, before: v1, competing: [v2, v3], after: { version: after.row_version ?? after.version, title: after.title }, history: brief(history, id) });
    assert.equal(after.row_version ?? after.version, v3 + 1, "The re-applied Save is accepted at the Version after Version N");
    assert.equal(after.title, storedWeekly, "The stale title never reached the Task: nothing was merged");
    assert.deepEqual(ownSteps(history, id), ["TaskCreated none>1", `TaskEdited ${v1}>${v2}`, `TaskEdited ${v2}>${v3}`, `TaskEdited ${v3}>${v3 + 1}`], "The two competing edits, then one Save from Version N");
    assert.equal(await rejections(id), 2, "Exactly the two refused attempts are in the History");
    await showRecurrence();
    await openDialog();
    assert.deepEqual(pressedDays(await measureNow()), ["Mon", "Tue", "Wed", "Fri", "Sun"], "The re-applied rule reads back");
    await closeDialog();
  }

  // The editor's own Save, with the same rules.
  async function writeEditorConflict() {
    await openTask(storedWeekly);
    const id = await until("Editor id", editorId, Boolean);
    const before = await session.showTask(id);
    const v1 = before.row_version ?? before.version;
    await typeDraftTitle("Reviewed metrics");
    await session.patchTask(storedWeekly, { description: "Changed elsewhere." });
    const competing = await session.showTask(id);
    const v2 = competing.row_version ?? competing.version;
    assert.equal(v2, v1 + 1);
    await click("button", "Save changes");
    const alert = await until("A refusal in the editor", () => evaluate(`document.querySelector("#task-conflict-reason")?.textContent ?? null`), Boolean);
    const state = async () => { await pause(250); return evaluate(`(() => ({
      save: ${buttonState(".task-editor-foot", "Save changes")}, resubmit: ${buttonState(".task-editor-foot", "Resubmit")},
      review: ${buttonState(".task-conflict-actions", "Review conflict")}, start: ${buttonState(".task-conflict-actions", "Start from Version")},
      note: document.querySelector("#task-conflict-reason")?.textContent ?? null,
      comparison: document.querySelector(".task-conflict .conflict-rows")?.textContent ?? null,
      fieldRows: [...document.querySelectorAll(".task-conflict .conflict-field")].map((node) => node.getAttribute("data-field")),
      latestValues: document.querySelector(".task-conflict dl")?.textContent ?? null,
      reference: document.querySelector(".task-conflict[data-started]")?.textContent ?? null,
      actions: ${placement(".task-conflict-actions")},
      title: document.querySelector(".task-editor [name=title]")?.value ?? null,
      footer: document.querySelector(".task-editor-state")?.textContent ?? null }))()`); };
    const refused = await state();
    report({ kind: "journey-editor-conflict-refused", compact, alert, ...refused });
    assert.equal(alert, refusedNote(v2), "The refused note is the L3's copy, with the Version from the data");
    assert.equal(refused.save?.aria, "true");
    assert.equal(refused.save?.describedby, "task-conflict-reason");
    assert.equal(refused.save?.disabledAttr, false);
    assert.equal(refused.resubmit, null, "The draft's button reads Save changes, never Resubmit");
    assert.ok(refused.save?.blocked && refused.save?.solid, "A refused Save is the dirty primary, marked blocked");
    assert.ok(near(refused.save?.opacity, 0.6), "…drawn as the dimmed primary Save Series uses");
    assert.ok(refused.review && !refused.review.aria);
    assert.equal(refused.start, null);
    assert.equal(refused.comparison, null);
    assert.equal(refused.title, "Reviewed metrics", "The draft is kept");
    assert.ok(refused.actions?.visible, `The conflict's actions are on the screen without scrolling (top ${refused.actions?.top}, bottom ${refused.actions?.bottom}, window ${refused.actions?.windowHeight})`);
    await shot("editor", "journey-editor-conflict-refused", false);
    const rejected = await historyLength(id);
    await click("button", "Save changes");
    await pause(300);
    assert.equal(await historyLength(id), rejected, "Pressing a blocked Save writes nothing");
    await click("button", "Review conflict");
    const comparison = await until("The comparison", () => evaluate(`document.querySelector(".task-conflict .conflict-rows")?.textContent ?? null`), Boolean);
    const reviewed = await state();
    report({ kind: "journey-editor-conflict-reviewed", compact, comparison, note: reviewed.note, fieldRows: reviewed.fieldRows, latestValues: reviewed.latestValues, save: reviewed.save, review: reviewed.review, start: reviewed.start, actions: reviewed.actions, title: reviewed.title });
    assert.deepEqual(reviewed.fieldRows, ["title"], "One row for each field Save would carry: the title, not the description the other writer changed");
    assert.ok(comparison.includes("Reviewed metrics") && comparison.includes(storedWeekly), comparison);
    assert.ok(reviewed.latestValues.includes(String(v2)), reviewed.latestValues);
    assert.equal(reviewed.note, reviewedNote(v2));
    assert.equal(reviewed.save?.aria, "true");
    assert.ok(reviewed.save?.blocked, "A reviewed conflict still blocks Save, drawn dimmed");
    assert.ok(near(reviewed.save?.opacity, 0.6));
    assert.equal(reviewed.review, null);
    assert.ok(reviewed.start && !reviewed.start.aria, "Start from Version N is offered once reviewed");
    assert.equal(reviewed.title, "Reviewed metrics");
    await shot("editor", "journey-editor-conflict-reviewed", false);
    await click("button", "Save changes");
    await pause(300);
    assert.equal(await historyLength(id), rejected, "Save after the review still writes nothing");
    await click("button", `Start from Version ${v2}`);
    const started = await until("The started state", state, (now) => now.reference !== null);
    report({ kind: "journey-editor-conflict-started", compact, reference: started.reference, save: started.save, title: started.title, footer: started.footer, actions: started.actions });
    assert.equal(await historyLength(id), rejected, "Start from Version N sends nothing");
    assert.equal(started.note, null);
    assert.equal(started.title, storedWeekly, "The form holds the latest accepted title; the stale one is not merged");
    assert.ok(started.reference.includes(`Started from Version ${v2}`) && started.reference.includes("Reviewed metrics") && started.reference.includes(storedWeekly), started.reference);
    assert.equal(started.footer, `Saved · Version ${v2}`, "Nothing differs from Version N yet");
    assert.equal(started.save?.aria, "true", "Save waits for a change");
    assert.equal(started.save?.blocked, false, "…and is the resting secondary, not drawn as blocked");
    assert.ok(near(started.save?.opacity, 1));
    await shot("editor", "journey-editor-conflict-started", false);
    await click("button", "Save changes");
    await pause(300);
    assert.equal(await historyLength(id), rejected, "A bare Save sends no no-op");
    // Re-apply the title, with a second competing edit landing first: the flow repeats from the new Version.
    await typeDraftTitle("Reviewed metrics");
    await session.patchTask(storedWeekly, { description: "Changed again." });
    const third = await session.showTask(id);
    const v3 = third.row_version ?? third.version;
    assert.equal(v3, v2 + 1);
    await click("button", "Save changes");
    const second = await until("A second refusal", () => evaluate(`document.querySelector("#task-conflict-reason")?.textContent ?? null`), Boolean);
    assert.equal(second, refusedNote(v3), "The second conflict names Version N from the data");
    assert.equal((await state()).reference, null, "The earlier reference gives way to the new conflict");
    assert.equal(await rejections(id), 2, "Two refusals are in the History");
    await click("button", "Review conflict");
    await until("The second comparison", () => evaluate(`document.querySelector(".task-conflict .conflict-rows")?.textContent ?? null`), Boolean);
    await click("button", `Start from Version ${v3}`);
    await until("The second started state", state, (now) => now.reference !== null && now.reference.includes(`Started from Version ${v3}`));
    assert.equal((await state()).title, storedWeekly);
    await typeDraftTitle("Reviewed metrics");
    await click("button", "Save changes");
    await until("Saved footer", footerText, (text) => text === `Saved · Version ${v3 + 1}`);
    const after = await session.showTask(id);
    const history = await session.history(id);
    report({ kind: "journey-editor-conflict-public", compact, before: v1, competing: [v2, v3], after: { version: after.row_version ?? after.version, title: after.title }, history: brief(history, id) });
    assert.equal(after.row_version ?? after.version, v3 + 1);
    assert.equal(after.title, "Reviewed metrics", "The re-applied title is written once, from Version N");
    assert.deepEqual(ownSteps(history, id), ["TaskCreated none>1", `TaskEdited ${v1}>${v2}`, `TaskEdited ${v2}>${v3}`, `TaskEdited ${v3}>${v3 + 1}`]);
    assert.equal(await rejections(id), 2);
  }

  report({ kind: "round3", side, compact, theme, journey });
  if (journey === "create") await writeCreate();
  else if (journey === "save") await writeSave();
  else if (journey === "skip") await writeSkip();
  else if (journey === "conflict") await writeConflict();
  else if (journey === "editorconflict") await writeEditorConflict();
  else if (smoke) {
    await overviewRecord();
    await storedDialog(storedWeekly, "weekly", storedStates[0][2]);
    if (after) await createStates();
  } else {
    await overviewRecord();
    for (const [title, state, expect] of storedStates) await storedDialog(title, state, expect);
    if (after) await createStates();
  }
}
