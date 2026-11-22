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
  report, selectorNode, shot, smoke,
}) {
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
    input.dispatchEvent(new Event("input", { bubbles: true })); return input.value; })()`);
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

  // ---- Stored weekly Series: the held read-only dialog before, the locked editor after. ----
  async function storedWeeklyDialog() {
    await openTask(storedWeekly);
    await showRecurrence();
    await openDialog();
    await frame("stored-weekly");
    if (after) {
      const geometry = await evaluate(`(${measureDialog})()`);
      assert.equal(geometry.title.text, "Series recurrence");
      assert.equal(geometry.cards.length, 5);
      assert.deepEqual(geometry.cards.filter(({ checked }) => checked === "true").map(({ name }) => name), ["Weekly on chosen days"]);
      assert.deepEqual(geometry.days.filter(({ pressed }) => pressed === "true").map(({ name }) => name), ["Mon", "Wed", "Fri", "Sun"]);
      assert.ok(geometry.footer.buttons.some(({ name }) => name === "Skip Occurrence"), "A stored Series offers Skip Occurrence");
      assert.ok(geometry.footer.buttons.some(({ name }) => name === "Save Series"));
      assert.equal(geometry.rule.code, "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU");
      assert.equal(geometry.depends, null, "No Depends on row on a stored Series");
    }
    await closeDialog();
    await closeTask();
  }

  // ---- Create Series: the five locked patterns on a Task with no Series. ----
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
    await frame("create-monthly-date");
    await click("radio", "Monthly by position");
    await setSelect("Position in month", -1);
    await setSelect("Day of week", "FR");
    await until("The last Friday rhythm", sentence, (text) => text === "The last Fri of each month. The date moves.");
    await frame("create-monthly-position");
    await closeDialog();
    await closeTask();
  }
  const measureNow = () => evaluate(`(${measureDialog})()`);

  // The start button opens a calendar; pick a day of the month it shows. The
  // receipt keeps what the calendar offered, so a miss is visible.
  async function pickStart(day) {
    await focusNode(".series-start");
    await press("Enter");
    const cells = `[data-slot="popover-content"] [data-slot="calendar-day"]`;
    const offered = await until("Calendar", () => evaluate(`[...document.querySelectorAll(${JSON.stringify(cells)})].map((node) => node.getAttribute("data-value"))`), (values) => values.length > 0);
    const target = offered.find((value) => value.endsWith(`-${String(day).padStart(2, "0")}`));
    report({ kind: "start-pick", day, offered: offered.length, target: target ?? null });
    assert.ok(target, `The calendar offers the ${day}th`);
    await evaluate(`document.querySelector(${JSON.stringify(`${cells}[data-value="${target}"]`)}).setAttribute("data-r3-pick", ""); true`);
    await focusNode("[data-r3-pick]");
    await press("Enter");
    await until("Start picked", () => evaluate(`document.querySelector(".series-start")?.textContent.trim() ?? null`), (text) => /November 18/.test(text ?? ""));
    await idle();
  }

  report({ kind: "round3", side, compact, theme, smoke: Boolean(smoke) });
  await overviewRecord();
  await storedWeeklyDialog();
  if (after) await createStates();
}
