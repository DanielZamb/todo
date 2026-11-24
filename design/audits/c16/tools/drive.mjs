import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { withCleanup } from "../../../../harness/src/cleanup-error.mjs";
import { chromiumWindow } from "../../../../harness/src/electron/chromium.ts";
import { chromiumPipe } from "../../../../harness/src/electron/pipe.ts";
import { untilAborted } from "../../../../harness/src/process-group.ts";
import fixture from "./fixture.json" with { type: "json" };
import { captureDependencyStates } from "./dependency-states.mjs";
import { captureHistoryStates } from "./history-states.mjs";
import { observe } from "./observe.mjs";
import { capturePlanning } from "./planning.mjs";
import { seed } from "./seed.mjs";

const [side, runtime, app, out, day, layout, theme, scene] = process.argv.slice(2);
const candidate = side === "candidate";
const held = side === "held";
const compact = layout === "compact";
assert.ok(["candidate", "rewrite", "held"].includes(side));
assert.ok(["light", "dark"].includes(theme) && ["wide", "compact"].includes(layout));
const { passphrase, port, build } = JSON.parse(readFileSync(0, "utf8"));
const signal = AbortSignal.timeout(72_000);
const report = (record) => console.log(JSON.stringify(record));
const session = await seed({
  origin: `http://127.0.0.1:${port}`, passphrase, day, candidate, signal,
});
report({ kind: "public-readback", ...session.publicState });
const flags = [
  "--no-sandbox", "--disable-gpu", "--use-mock-keychain", "--remote-debugging-pipe",
  "--disable-background-networking", app, ...(candidate ? [] : ["--scratch"]),
];
const child = spawn(runtime, flags, { stdio: ["pipe", "pipe", "inherit", "pipe", "pipe"] });
const exit = new Promise((done, reject) => {
  child.once("error", reject);
  child.once("close", (exitCode, exitSignal) => done({ exitCode, signal: exitSignal }));
});
void exit.catch(() => undefined);
const [write, read] = [child.stdio[3], child.stdio[4]];
assert.ok(write instanceof Writable && read instanceof Readable);
const pipe = chromiumPipe({ write, read });
const main = new Set();
createInterface({ input: child.stdout }).on("line", (line) => {
  const record = JSON.parse(line);
  main.add(record.kind);
  report({ ...record, nativePid: child.pid });
});
const pause = (ms) => delay(ms, undefined, { signal });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const titles = fixture.tasks.map(({ title }) => title);
let page;

async function find(role, names, required = true) {
  const alternatives = Array.isArray(names) ? names : [names];
  const end = Date.now() + (required ? 2600 : 180);
  while (Date.now() < end) {
    const elements = await page.elements(signal);
    for (const name of alternatives) {
      const found = elements.find((element) => element.role === role && (
        name instanceof RegExp ? name.test(element.name) : element.name === name
      ));
      if (found?.node !== undefined) return found;
    }
    await pause(60);
  }
  if (!required) return undefined;
  throw new Error(`Missing ${role} ${alternatives.join(" | ")}`);
}

async function click(role, names, required = true) {
  const element = await find(role, names, required);
  if (element) await page.click(element.node, signal);
  return Boolean(element);
}

async function evaluate(expression) {
  const result = await page.command("Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true,
  }, signal);
  assert.ok(!result.exceptionDetails, "Target evaluation failed");
  return result.result.value;
}

async function selectorNode(selector, label) {
  const document = await page.command("DOM.getDocument", { depth: 0 }, signal);
  const { nodeId } = await page.command("DOM.querySelector", {
    nodeId: document.root.nodeId, selector,
  }, signal);
  assert.ok(nodeId, `Missing ${label}`);
  const { node } = await page.command("DOM.describeNode", { nodeId }, signal);
  return node.backendNodeId;
}

async function selectorClick(selector, label) {
  await page.click(await selectorNode(selector, label), signal);
}

async function scrollIntoView(selector, label) {
  const backendNodeId = await selectorNode(selector, label);
  await page.command("DOM.scrollIntoViewIfNeeded", { backendNodeId }, signal);
}

async function stableHit(selector) {
  const expression = `(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    if (!button) return null;
    const { left, top, right, bottom, width, height } = button.getBoundingClientRect();
    const x = (Math.max(0, left) + Math.min(innerWidth, right)) / 2;
    const y = (Math.max(0, top) + Math.min(innerHeight, bottom)) / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, rect: { left, top, right, bottom, width, height },
      hitTag: hit?.tagName.toLowerCase() ?? null, onTarget: Boolean(hit && button.contains(hit)) };
  })()`;
  const until = Date.now() + 2500;
  let previous;
  while (Date.now() < until) {
    const current = await evaluate(expression);
    if (current?.onTarget && previous?.onTarget && JSON.stringify(current) === JSON.stringify(previous)) return current;
    previous = current;
    await pause(100);
  }
  report({ kind: "target-occlusion", observation: previous });
  throw new Error("Named Task button has no stable unobstructed hit point");
}

// Round 4, RW-4 (L3 12:25, option A), rewrite only, Wide Light: a Dependencies neighbour row draws its Task id with Copy on hover,
// on keyboard focus and in the row's menu, and never at rest (the main list row's own rule: the actions show with the row, and the id
// shows beside the Copy button while it is hovered or holds focus). The Blocks list of the History Task, scrolled into view: at rest,
// the pointer on the first row's Copy button, keyboard focus on that button, keyboard focus on the row's menu button with the menu open.
async function captureNeighbourRows() {
  const row = '.dependency-list[aria-label="Blocks"] .dependency-row';
  const copy = `${row} .task-row-id-copy`;
  const trigger = `${row} .task-row-actions button[aria-label^="Task actions for"]`;
  // The row's actions' opacity and whether the id is drawn.
  const drawn = () => evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(row)});
    return [getComputedStyle(row.querySelector(".task-row-actions")).opacity,
      getComputedStyle(row.querySelector(".task-row-identity code")).visibility];
  })()`);
  await scrollIntoView(row, "Blocks neighbour row");
  await pause(150);
  await shot("dependencies", "rows-rest");
  assert.deepEqual(await drawn(), ["0", "hidden"], "RW-4: a neighbour row draws no id and no actions at rest");
  const centre = await evaluate(`(() => {
    const { left, top, width, height } = document.querySelector(${JSON.stringify(copy)}).getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  })()`);
  await page.command("Input.dispatchMouseEvent", { type: "mouseMoved", ...centre }, signal);
  await pause(150);
  await shot("dependencies", "rows-hover");
  assert.deepEqual(await drawn(), ["1", "visible"], "RW-4: a neighbour row draws its id with Copy under the pointer");
  await page.command("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 }, signal);
  await key("Shift", "ShiftLeft", 16);
  await evaluate(`document.querySelector(${JSON.stringify(copy)}).focus()`);
  await pause(150);
  await shot("dependencies", "rows-focus");
  assert.deepEqual(await drawn(), ["1", "visible"], "RW-4: a neighbour row draws its id with Copy on keyboard focus");
  await evaluate(`document.querySelector(${JSON.stringify(trigger)}).focus()`);
  await key("ArrowDown", "ArrowDown", 40);
  if (!(await find("menuitem", /^Copy Task id/, false))) await selectorClick(trigger, "neighbour row menu");
  await find("menuitem", /^Copy Task id/);
  await shot("dependencies", "rows-focus-menu");
  await key("Escape", "Escape", 27);
}

// Round 4, RW-4, rewrite only, Compact Dark, in the Dependencies drill-in: a neighbour row's menu, open, with Copy Task id.
async function captureNeighbourMenu() {
  const row = '.dependency-list[aria-label="Blocks"] .dependency-row';
  await scrollIntoView(row, "Blocks neighbour row");
  await selectorClick(`${row} .task-row-actions button[aria-label^="Task actions for"]`, "neighbour row menu");
  await find("menuitem", /^Copy Task id/);
  await shot("dependencies", "rows-menu");
  await key("Escape", "Escape", 27);
}

// Fix round 1, native assertions in the states the captures already reach (the renderer has no DOM test environment).
// R3, Compact: the History view's header is "<- Task title", History, then the menu; no Back/HISTORY/title/id stack.
async function assertCompactHistoryHeader() {
  assert.deepEqual(await evaluate(`(() => {
    const bar = document.querySelector(".history-view-bar");
    return [
      bar?.querySelector("button")?.getAttribute("aria-label"),
      bar?.querySelector(".history-view-back-title")?.textContent,
      bar?.querySelector(".history-view-name")?.textContent,
      document.querySelector(".history-view-head") === null,
    ];
  })()`), ["Back to Task", fixture.history.task, "History", true], "Compact History header");
}

// R3, Compact: the Dependencies drill-in has the section header and no field chips. A section's Back leaves the section, not the editor.
// The Dependency dialog (P1 8ee817a3, candidate 16's picker): opened from Add dependency, shot with its rows, and closed. Both
// products title it "<Task> depends on…" and close it with Close.
async function captureDependencyDialog() {
  await click("button", "Add dependency");
  await find("dialog", /depends on…$/u);
  await pause(700);
  await shot("dependencies", "dialog");
  await click("button", "Close");
  assert.ok(!(await find("dialog", /depends on…$/u, false)), "The Dependency dialog closes");
}

async function assertDependenciesSection() {
  assert.deepEqual(await evaluate(`(() => {
    const heading = document.querySelector(".task-editor-heading");
    return {
      section: heading?.getAttribute("data-section"),
      back: heading?.querySelector("button")?.getAttribute("aria-label"),
      backTitle: heading?.querySelector(".task-editor-back-title")?.textContent,
      name: heading?.querySelector(".task-editor-section-name")?.textContent,
      chips: document.querySelector(".task-editor-nav") !== null,
    };
  })()`), {
    section: "dependencies", back: "Back to Task", backTitle: fixture.history.task, name: "Dependencies", chips: false,
  }, "Compact Dependencies header and no field chips");
}

// R2, Wide: history/full keeps the Task's details beside the record with the History tab on show, and the list is hidden.
async function assertRecordBesideDetails() {
  assert.deepEqual(await evaluate(`(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    const record = box(".shell-record .history-view");
    const detail = box(".shell-detail");
    return [
      document.querySelector('.task-detail-tabs [role="tab"][aria-selected="true"]')?.textContent,
      Boolean(record && detail && detail.width > 0 && record.right <= detail.left + 1),
      document.querySelector(".shell-pane")?.hidden === true,
    ];
  })()`), ["History", true, true], "Wide history/full: History tab, record left of the details, list hidden");
}

// Round 4, R3 and RW-4, rewrite only, Compact Dark: the History header's menu holds Copy Task id.
async function captureHistoryMenu() {
  await click("button", "Task actions");
  await find("menuitem", /^Copy Task id/);
  await shot("history", "menu-open");
  await key("Escape", "Escape", 27);
}

async function open(title) {
  if (candidate) {
    const waitForRow = `(() => {
      const row = [...document.querySelectorAll(".task-row")].find(row =>
        row.querySelector(".task-title")?.textContent === ${JSON.stringify(title)}
        && row.getBoundingClientRect().height > 0);
      return row?.getAttribute("data-task-id");
    })()`;
    const rowDeadline = Date.now() + 5000;
    let selector = await evaluate(waitForRow);
    while (typeof selector !== "string" && Date.now() < rowDeadline) {
      await pause(80);
      selector = await evaluate(waitForRow);
    }
    assert.equal(typeof selector, "string", `The fixture Task did not render: ${title}`);
    assert.match(selector, /^[\w:.-]+$/u);
    const selectorText = `.task-row[data-task-id="${selector}"] .task-content`;
    const node = await selectorNode(selectorText, title);
    const target = (await page.elements(signal)).find((element) => element.node === node);
    assert.equal(target?.role, "button");
    assert.ok(target.name.includes(title));
    await page.command("DOM.scrollIntoViewIfNeeded", { backendNodeId: node }, signal);
    const hit = await stableHit(selectorText);
    report({ kind: "target-activation", screen: "list", role: target.role, name: target.name, title, ...hit });
    const point = { x: hit.x, y: hit.y, button: "left", clickCount: 1 };
    await page.command("Input.dispatchMouseEvent", { type: "mousePressed", ...point }, signal);
    await page.command("Input.dispatchMouseEvent", { type: "mouseReleased", ...point }, signal);
    if (compact) {
      const question = await find("heading", "What do you want to change?");
      const current = await evaluate('document.querySelector(".editor-ask-title")?.textContent');
      assert.equal(current, title);
      report({ kind: "target-navigation", screen: "editor", title: current, role: question.role, name: question.name });
    } else {
      const field = await find("textbox", /^Title$/i);
      assert.equal(await page.readText(field.node, signal), title);
    }
  } else {
    await click("button", `Open ${title}`);
  }
}

async function fill(role, name, value) {
  const element = await find(role, name);
  await page.fill(element.node, value, signal);
}

// The Series conflict (rewrite only; candidate 15's conflicts() has no Series rule and candidate 16 has no such view): the dialog
// adds Tuesday to the weekly rule, another client takes Friday out through the public API, Save Series is refused and the view
// opens in the dialog with the rule as a choice. Frames: draft, note, open, scrolled (Wide: one frame mid-dialog), choice, resolved.
// S6: while the editor's note stands Save changes is the dimmed primary: aria-disabled, 0.6, the note named as its reason.
async function saveHeld() {
  await pause(300);
  return evaluate(`(() => {
    const save = [...document.querySelectorAll(".task-editor-foot button")].find((button) => button.textContent.trim() === "Save changes");
    if (!save) return null;
    return {
      ariaDisabled: save.getAttribute("aria-disabled"),
      held: save.hasAttribute("data-held"),
      opacity: getComputedStyle(save).opacity,
      reason: save.getAttribute("aria-describedby"),
      reasonText: document.getElementById(save.getAttribute("aria-describedby") ?? "")?.textContent ?? null,
    };
  })()`);
}

async function captureSeriesConflict() {
  const title = "Review the release metrics";
  await open(title);
  // Compact edits a field on its own page: open the Recurrence page first. The dialog's trigger shares the page's name with the
  // field navigation, so it is clicked by its class.
  if (compact) await click("button", /^Recurrence/);
  await selectorClick(".series-recurrence-action", "Edit Series");
  await find("dialog", "Series recurrence");
  const openedVersion = await session.taskVersion(title);
  await click("button", "Tue");
  await shot("series-conflict", "draft");
  const latestVersion = await session.competeRule(title, "FREQ=WEEKLY;BYDAY=MO,WE,SU");
  await click("button", "Save Series");
  await find("button", "Review conflict");
  // The conflict is said once: while the dialog is open the editor behind it does not offer a second Review conflict.
  const said = (selector) => evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  const once = { editorNotes: await said(".task-conflict"), dialogNotes: await said(".series-conflict-block") };
  assert.deepEqual(once, { editorNotes: 0, dialogNotes: 1 }, "One Review conflict while the Series dialog is open");
  report({ kind: "series-conflict-said-once", ...once });
  // S5: while the conflict stands Save Series and Skip Occurrence look unavailable (aria-disabled, dimmed).
  const held = await evaluate(`[...document.querySelectorAll(".series-dialog .series-footer button")].map((button) => [button.textContent.trim(), button.getAttribute("aria-disabled")])`);
  assert.deepEqual(held, [["Skip Occurrence", "true"], ["Save Series", "true"]], "Save Series and Skip Occurrence are held while the conflict stands");
  report({ kind: "series-conflict-held-ui", held });
  await shot("series-conflict", "note");
  await click("button", "Review conflict");
  await find("heading", "Resolve task conflict");
  await shot("series-conflict", "open");
  const words = await evaluate(`({
    rows: [...document.querySelectorAll(".conflict-changes li")].map((row) => row.textContent),
    mineMarks: [...document.querySelectorAll('.series-dialog .resolution-option[data-choice="mine"] .rule-card mark')].map((mark) => mark.textContent),
    latestMarks: [...document.querySelectorAll('.series-dialog .resolution-option[data-choice="latest"] .rule-card mark')].map((mark) => mark.textContent),
    glyphs: document.querySelectorAll('.series-dialog .resolution-option .rule-card .preset-glyph').length,
    diffSlots: document.querySelectorAll('.series-dialog .resolution-option[data-choice="mine"] .rule-card .preset-glyph i[data-diff]').length,
    mine: document.querySelector('.series-dialog .resolution-option[data-choice="mine"] .resolution-value')?.textContent,
    latest: document.querySelector('.series-dialog .resolution-option[data-choice="latest"] .resolution-value')?.textContent,
    fork: document.querySelector(".series-dialog .conflict-fork")?.textContent,
    steps: [...document.querySelectorAll(".series-dialog .conflict-step h2")].map((heading) => heading.textContent),
    foot: document.querySelector(".series-dialog .conflict-foot")?.textContent,
    footAlerts: document.querySelectorAll('.series-dialog .conflict-foot [role="alert"]').length,
    footClear: (() => {
      const foot = document.querySelector(".series-dialog .conflict-foot");
      const text = foot.firstElementChild.getBoundingClientRect();
      const button = foot.querySelector("button").getBoundingClientRect();
      return text.right <= button.left + 1;
    })(),
  })`);
  // The rule is a choice, each card with its differing words marked (G2a).
  assert.ok(words.rows.some((row) => row.startsWith("Rule")), "The rule is a row of the conflict");
  // S3: day by day and by RRULE entry: yours marks Tue and Fri, theirs marks nothing; each side is the dialog's own glyph.
  assert.deepEqual(words.mineMarks, ["Tue", "Fri", "TU", "FR"], "Yours marks the days it has that the latest lacks, one by one");
  assert.deepEqual(words.latestMarks, [], "The latest marks nothing: it only lost days");
  assert.equal(words.glyphs, 2, "Each side is drawn as the dialog's glyph");
  assert.equal(words.diffSlots, 2, "The glyph marks Tue and Fri on yours");
  assert.match(words.mine, /^Weekly on chosen days Mon Tue Wed Fri SunFREQ=WEEKLY;BYDAY=MO,TU,WE,FR,SU$/u);
  assert.match(words.latest, /^Weekly on chosen days Mon Wed SunFREQ=WEEKLY;BYDAY=MO,WE,SU$/u);
  // S2: the base card names the Version the dialog opened on, never the latest.
  assert.ok(words.fork.includes(`Version ${openedVersion}You started here`), "The base is the Version the dialog opened on");
  assert.ok(words.fork.includes(`Version ${latestVersion}Saved elsewhere`), "The latest is the Version the refusal named");
  assert.ok(openedVersion < latestVersion, "The base is older than the latest");
  assert.ok(words.steps.some((step) => step.includes("Choose the rule to keep")), "The step is the rule to keep");
  // S4: the footer is the Task view's: the count, no stale-Version text, and nothing wrapped into the buttons.
  assert.ok(words.foot.includes("1 choice left"), "The footer counts the choices left");
  assert.equal(words.footAlerts, 0, "The footer has no red error line for a refusal");
  assert.ok(!words.foot.includes("stale"), "No stale-Version text in the footer");
  assert.ok(words.footClear, "The footer's words stay clear of its buttons");
  report({ kind: "series-conflict-rule-ui", ...words });
  if (!compact) {
    // One Wide frame scrolled mid-dialog: the dialog body is one scroll region and the footer stays pinned under it.
    const scrolled = await evaluate(`(() => {
      const scroll = document.querySelector(".series-dialog .conflict-scroll");
      const foot = document.querySelector(".series-dialog .conflict-foot");
      const dialog = document.querySelector(".series-dialog");
      if (!scroll || !foot || !dialog) return null;
      const room = scroll.scrollHeight - scroll.clientHeight;
      scroll.scrollTo({ top: Math.floor(room / 2) });
      const box = foot.getBoundingClientRect();
      const frame = dialog.getBoundingClientRect();
      return { room, top: scroll.scrollTop, scrolls: getComputedStyle(scroll).overflowY, footInside: box.bottom <= frame.bottom + 1 && box.top >= frame.top };
    })()`);
    assert.ok(scrolled && scrolled.room > 0 && scrolled.top > 0 && scrolled.scrolls === "auto" && scrolled.footInside, "The dialog body scrolls as one region with the footer pinned");
    report({ kind: "series-conflict-scroll-ui", ...scrolled });
    await pause(150);
    await shot("series-conflict", "scrolled");
    await evaluate('document.querySelector(".series-dialog .conflict-scroll").scrollTo({ top: 0 })');
  }
  await selectorClick('.series-dialog .resolution-option[data-choice="mine"]', "Your change");
  await shot("series-conflict", "choice");
  await click("button", /^Save resolution$/i);
  const deadline = Date.now() + 4000;
  let version = await session.taskVersion(title);
  while (version !== 3 && Date.now() < deadline) {
    await pause(100);
    version = await session.taskVersion(title);
  }
  assert.equal(version, 3, "The resolution is accepted as Version 3");
  await pause(350);
  report({ kind: "series-conflict-resolved", version });
  // L1: the Task's banner says it, as the Task conflict's does.
  const banner = await evaluate('document.querySelector(".task-resolved-live")?.textContent ?? null');
  assert.match(banner, /^Conflict resolved\. Saved as Version 3, /u, "The Series resolution says it was resolved");
  report({ kind: "series-conflict-banner-ui", banner });
  await shot("series-conflict", "resolved");
  // A second stale Save Series, left unresolved: closing the dialog with Escape gives the editor's own note back, once, and
  // parks the draft with the Task (S1): the Task says Unsaved changes, and Edit Series… opens on the draft, at its base.
  if (!(await said(".series-recurrence-action"))) await click("button", /^Recurrence/);
  await selectorClick(".series-recurrence-action", "Edit Series");
  await find("dialog", "Series recurrence");
  const openedAgain = await session.taskVersion(title);
  await click("button", "Tue");
  const latestAgain = await session.competeRule(title, "FREQ=WEEKLY;BYDAY=MO,WE,TH");
  await click("button", "Save Series");
  await find("button", "Review conflict");
  assert.deepEqual(
    { editorNotes: await said(".task-conflict"), dialogNotes: await said(".series-conflict-block") },
    { editorNotes: 0, dialogNotes: 1 },
    "One Review conflict while the Series dialog is open, the second time too",
  );
  await key("Escape", "Escape", 27);
  const closeBy = Date.now() + 3000;
  while ((await said(".series-dialog")) !== 0 && Date.now() < closeBy) await pause(80);
  const closed = { dialogs: await said(".series-dialog"), editorNotes: await said(".task-conflict"), dialogNotes: await said(".series-conflict-block") };
  assert.deepEqual(closed, { dialogs: 0, editorNotes: 1, dialogNotes: 0 }, "The editor's note returns, once, when the dialog closes");
  report({ kind: "series-conflict-returned", ...closed });
  const closedHeld = await saveHeld();
  assert.ok(closedHeld && closedHeld.ariaDisabled === "true" && closedHeld.held && closedHeld.opacity === "0.6" && closedHeld.reason === "task-conflict-reason",
    "Save changes is held again once the dialog closes on the conflict");
  report({ kind: "series-conflict-save-held-ui", ...closedHeld });
  await shot("series-conflict", "closed");
  // S1: parked, not discarded: the Task is unsaved, never "Saved", while the draft waits.
  const parked = await evaluate('(() => { const state = document.querySelector(".task-editor-state"); return state ? { text: state.textContent, state: state.getAttribute("data-state") } : null; })()');
  assert.ok(parked && parked.state === "dirty" && parked.text.startsWith("Unsaved changes"), "The Task says Unsaved changes while the rule draft is parked");
  report({ kind: "series-conflict-parked-ui", ...parked });
  // Edit Series… restores the draft at its base: the rule preview is the draft's (Tue taken out), not the latest stored rule.
  if (!(await said(".series-recurrence-action"))) await click("button", /^Recurrence/);
  await selectorClick(".series-recurrence-action", "Edit Series");
  await find("dialog", "Series recurrence");
  await find("button", "Review conflict");
  const restored = await evaluate(`({
    preview: document.querySelector(".series-dialog .rule-preview code")?.textContent,
    editorNotes: document.querySelectorAll(".task-conflict").length,
    dialogNotes: document.querySelectorAll(".series-conflict-block").length,
    held: [...document.querySelectorAll(".series-dialog .series-footer button")].map((button) => button.getAttribute("aria-disabled")),
  })`);
  assert.equal(restored.preview, "FREQ=WEEKLY;BYDAY=MO,WE,FR,SU", "The dialog opens on the parked draft, not on the latest stored rule");
  assert.deepEqual({ editorNotes: restored.editorNotes, dialogNotes: restored.dialogNotes }, { editorNotes: 0, dialogNotes: 1 }, "One Review conflict again, in the dialog");
  assert.deepEqual(restored.held, ["true", "true"], "Save Series and Skip Occurrence are held again");
  report({ kind: "series-conflict-restored-ui", ...restored });
  await shot("series-conflict", "restored");
  // The restored draft reviews against the Version it opened on.
  await click("button", "Review conflict");
  await find("heading", "Resolve task conflict");
  const fork = await evaluate('document.querySelector(".series-dialog .conflict-fork")?.textContent');
  assert.ok(fork.includes(`Version ${openedAgain}You started here`) && fork.includes(`Version ${latestAgain}Saved elsewhere`), "The restored draft is based on the Version the dialog first opened on");
  report({ kind: "series-conflict-restored-base-ui", fork });
}

async function key(key, code, windowsVirtualKeyCode) {
  for (const type of ["keyDown", "keyUp"]) {
    await page.command("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode }, signal);
  }
}

async function preferences(width, height) {
  await page.command("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 2, mobile: false,
  }, signal);
  await page.command("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: theme },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  }, signal);
  await page.command("Emulation.setTimezoneOverride", { timezoneId: fixture.zone }, signal);
}

async function shot(screen, state, geometry = false) {
  await evaluate("document.fonts.ready.then(() => true)");
  await pause(180);
  const observed = await evaluate(`(${observe})(${JSON.stringify({ geometry, titles })})`);
  const { pageText, populatedSecret, ...publicUi } = observed;
  assert.equal(populatedSecret, false);
  assert.doesNotMatch(pageText, /(?:ses|tok)_[\da-f]{64}|\/Users\/|\/private\/var\/|\/var\/folders\/|file:\/\//iu);
  assert.ok(!pageText.includes(passphrase));
  assert.equal(observed.view.width, compact ? 393 : 1280);
  assert.equal(observed.view.height, compact ? 426 : 927);
  assert.equal(observed.view.dpr, 2);
  assert.equal(observed.view.calendarDay, day);
  const themeMatches = observed.view.theme === theme;
  if (!themeMatches) report({ kind: "appearance-gap", screen, state, requested: theme, actual: observed.view.theme });
  const safeNames = /^[\w .?!:;#@,()+…·–—/-]{1,140}$/u;
  const ax = (await page.elements(signal))
    .filter(({ role, name }) => ["heading", "dialog", "tab", "status", "alert", "menu"].includes(role) && safeNames.test(name))
    .map(({ role, name }) => ({ role, name }));
  const { data } = await page.command("Page.captureScreenshot", {
    format: "png", fromSurface: true, captureBeyondViewport: false,
  }, signal);
  const png = Buffer.from(data, "base64");
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), observed.view.width * 2);
  assert.equal(png.readUInt32BE(20), observed.view.height * 2);
  const path = `${screen}/${state}--${layout}-${theme}.png`;
  const file = join(out, path);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, png, { flag: "wx", mode: 0o600 });
  report({ kind: "capture", side, build, screen, state, layout, requestedTheme: theme,
    themeMatches, path, sha256: sha(png), ax, ...publicUi });
}

async function captureCandidateSeries() {
  await fill("textbox", /^Search tasks$/i, "release metrics");
  const matches = await evaluate('Array.from(document.querySelectorAll(".task-row .task-title"), item => item.textContent)');
  const until = Date.now() + 2500;
  let titles = matches;
  while ((titles.length !== 1 || titles[0] !== "Review the release metrics") && Date.now() < until) {
    await pause(100);
    titles = await evaluate('Array.from(document.querySelectorAll(".task-row .task-title"), item => item.textContent)');
  }
  assert.deepEqual(titles, ["Review the release metrics"]);
  report({ kind: "series-search-readback", titles });
  await open("Review the release metrics");
  await shot("recurrence", "details-ready");
  await click("button", /^Recurrence/);
  await find("dialog", "Series recurrence");
  await shot("recurrence", "open");
  if (compact) {
    await scrollIntoView(".rhythm-next", "next five Occurrences");
    await shot("recurrence", "weekly-rhythm");
  }
  await click("button", /^Monthly by date$/);
  await fill("spinbutton", "Day of month", "31");
  await shot("recurrence", "monthly-date");
  if (compact) {
    await scrollIntoView(".rhythm-next", "next five Occurrences");
    await shot("recurrence", "monthly-rhythm");
  }
  await click("button", /^Monthly by position$/);
  await shot("recurrence", "monthly-position");
  await click("button", /^Weekdays$/);
  await shot("recurrence", "weekdays");
  await click("button", /^Daily$/);
  await shot("recurrence", "daily");
}

await withCleanup(async () => {
  while (!main.has("renderer-loaded")) {
    assert.equal(child.exitCode, null, "Electron exited during startup");
    await pause(60);
  }
  page = await chromiumWindow(pipe.send, pathToFileURL(join(app, "dist/renderer/index.html")), signal);
  await preferences(compact ? 393 : 1280, compact ? 426 : 927);
  if (!candidate) await page.command("Page.reload", {}, signal);
  await find("button", "Sign in");
  if (candidate && compact) {
    await click("button", "Compact mode");
    await preferences(393, 426);
  }
  if (scene === "ordinary" && !held && (candidate || theme === "light")) await shot("sign-in", "ready");
  await fill("textbox", [/^(?:Owner )?Passphrase$/i, /^Password$/i], passphrase);
  await click("button", "Sign in");
  if (!candidate) await click("button", /^Work(?:$| )/);
  if (candidate && compact) await find("button", "Navigate tasks");
  else await find("heading", [/^All Tasks$/i, /^Tasks$/i, /^Today$/i]);
  if (!candidate && !held && theme === "dark" && scene === "ordinary") {
    assert.equal(await evaluate('document.documentElement.dataset.appearance'), "dark");
    await click("button", compact ? "Navigate tasks" : /^Profile: Work$/i);
    await click("menuitem", "Sign out");
    await find("button", "Sign in");
    await shot("sign-in", "ready");
    await fill("textbox", /^Passphrase$/i, passphrase);
    await click("button", "Sign in");
    await click("button", /^Work(?:$| )/);
    await find("heading", /^All Tasks$/i);
  }
  await find("heading", ["Prepare launch notes", "Today", "Tasks", "All Tasks"], false);
  if (scene === "history-state") {
    await captureHistoryStates({ candidate, compact, page, signal, open, find, click, fill, pause, evaluate, report, shot });
    return;
  }
  if (scene === "dependency-states") {
    await captureDependencyStates({ candidate, compact, open, find, click, fill, pause, evaluate, report, shot });
    return;
  }
  if (scene === "planning") {
    await capturePlanning({ candidate, compact, state: session.publicState, click, evaluate, pause, report, scrollIntoView, shot });
    return;
  }
  if (candidate && scene === "series") {
    await captureCandidateSeries();
    return;
  }
  if (!["conflict", "secondary", "series-conflict"].includes(scene) && !held) {
    await shot("list", "ready", true);
    const nav = compact ? ["Navigate tasks", "Open navigation"] : [/^Profile(?:: Work)?$/i];
    await click("button", nav);
    await shot("profile-menu", "open");
    await key("Escape", "Escape", 27);
    await fill("textbox", /^Search tasks$/i, "release");
    await pause(450);
    await shot("search", "results");
    await fill("textbox", /^Search tasks$/i, "zzzz-no-audit-task");
    await pause(450);
    await shot("search", "empty");
    await fill("textbox", /^Search tasks$/i, "");
    await pause(400);
  }
  if (!candidate && scene === "series-conflict") {
    await captureSeriesConflict();
    return;
  }
  await open(held ? "Review the release metrics" : fixture.history.task);
  if (scene === "conflict" || scene === "secondary") {
    if (compact) await click("button", /^Title/); // Compact edits a field on its own page, on both builds
    await fill("textbox", /^Title$/i, fixture.conflict.draft);
    await shot("editor", "draft", true);
    await session.compete(fixture.conflict.competing);
    await shot("editor", "stale-draft");
    await click("button", /^Save changes$/i);
    if (!candidate) {
      // The rewrite says it in the Task details first; Review conflict opens the view that candidate 16 opens at once.
      await find("button", "Review conflict");
      const held = await saveHeld();
      assert.ok(held && held.ariaDisabled === "true" && held.held && held.opacity === "0.6" && held.reason === "task-conflict-reason" && /^Version \d+ was accepted since you opened this Task/u.test(held.reasonText ?? ""),
        "Save changes is the dimmed primary while the note stands, and names the note as its reason");
      report({ kind: "conflict-save-held-ui", ...held });
      await shot("conflict", "note");
      await click("button", "Review conflict");
    }
    await find("heading", "Resolve task conflict");
    await shot("conflict", "open");
    if (scene === "secondary") {
      const first = await session.mutationState();
      assert.equal(first.version, 3);
      assert.deepEqual(first.refusals.map(({ fromVersion }) => fromVersion), [2]);
      report({ kind: "conflict-first-public", ...first });
      await selectorClick('.resolution-option[data-choice="mine"]', "Your change");
      await session.compete("Prepare final release notes");
      if (!candidate) {
        // A newer Version reaches the rewrite while the person is choosing: the view says so, still shows the Version the refusal
        // named and keeps the choice. (Candidate 16 shows nothing until the refused Save.)
        const noticeExpression = `({
          notice: document.querySelector(".conflict-newer")?.textContent,
          version: document.querySelector('.conflict-fork [data-node="theirs"] span')?.textContent,
          chosen: document.querySelector('.resolution-option[data-choice="mine"]')?.getAttribute("aria-checked"),
        })`;
        const noticeExpected = { notice: "A newer Version arrived; saving will show it.", version: "Version 3", chosen: "true" };
        const noticeBy = Date.now() + 4500;
        let noticed = await evaluate(noticeExpression);
        while (JSON.stringify(noticed) !== JSON.stringify(noticeExpected) && Date.now() < noticeBy) {
          await pause(80);
          noticed = await evaluate(noticeExpression);
        }
        assert.deepEqual(noticed, noticeExpected);
        report({ kind: "conflict-newer-ui", ...noticed });
      }
      let actual;
      await shot("conflict", "competing-again");
      await click("button", "Save resolution");
      const deadline = Date.now() + 4000;
      actual = await session.mutationState();
      while (actual.version === 4 && actual.refusals.length === 1 && Date.now() < deadline) {
        await pause(100);
        actual = await session.mutationState();
      }
      report({ kind: "conflict-retry-public", ...actual });
      if (actual.version === 4) {
        assert.deepEqual(actual.refusals.map(({ fromVersion }) => fromVersion), [2, 3]);
        assert.equal(actual.title, "Prepare final release notes");
        const expression = `({
          version: document.querySelector('.conflict-fork [data-node="theirs"] span')?.textContent,
          latest: document.querySelector('.resolution-option[data-choice="latest"] .resolution-value')?.textContent,
          mine: document.querySelector('.resolution-option[data-choice="mine"] .resolution-value')?.textContent,
        })`;
        const expected = {
          version: "Version 4",
          latest: "Prepare final release notes", mine: fixture.conflict.draft,
        };
        const repaintBy = Date.now() + 4500;
        let shown = await evaluate(expression);
        while (JSON.stringify(shown) !== JSON.stringify(expected) && Date.now() < repaintBy) {
          await pause(80);
          shown = await evaluate(expression);
        }
        assert.deepEqual(shown, expected);
        report({ kind: "conflict-second-ui", ...shown });
        if (!candidate) {
          // The refused save says why the choice is gone, and the choice is gone.
          const reason = await evaluate(`({
            said: document.querySelector(".conflict-refreshed")?.textContent,
            chosen: document.querySelector('.resolution-option[data-choice="mine"]')?.getAttribute("aria-checked"),
          })`);
          assert.deepEqual(reason, { said: "Version 4 was accepted before your save. Choose again.", chosen: "false" });
          report({ kind: "conflict-refreshed-ui", ...reason });
        }
        await shot("conflict", "second-refusal");
        await selectorClick('.resolution-option[data-choice="mine"]', "Your change");
        await click("button", "Save resolution");
      } else {
        assert.fail("The stale resolution is refused a second time on both sides");
      }
      const settled = Date.now() + 4000;
      while (actual.version !== 5 && Date.now() < settled) {
        await pause(100);
        actual = await session.mutationState();
      }
      assert.equal(actual.version, 5);
      assert.equal(actual.title, fixture.conflict.draft);
      assert.deepEqual(actual.committedEdits.at(-1), { fromVersion: 4, toVersion: 5 });
      report({ kind: "conflict-secondary-resolved", ...actual });
      await shot("conflict", "secondary-resolved");
      return;
    }
    await selectorClick('.resolution-option[data-choice="mine"]', "Your change");
    await shot("conflict", "choice");
    await click("button", /^Save resolution$/i);
    await pause(350);
    if (!candidate) {
      // The rewrite says what the merge kept: here only the person's title changed, so "your changes" (candidate 16's text
      // is always "with both sets of changes").
      const sentence = "Conflict resolved. Saved as Version 4, with your changes.";
      const noticeBy = Date.now() + 3500;
      let said = await evaluate('document.querySelector(".task-resolved")?.textContent');
      while (said !== `${sentence}Dismiss` && Date.now() < noticeBy) {
        await pause(80);
        said = await evaluate('document.querySelector(".task-resolved")?.textContent');
      }
      assert.equal(said, `${sentence}Dismiss`);
      report({ kind: "conflict-resolved-ui", said });
      if (!compact) {
        // The details open at their top under the confirmation: nothing scrolled, and the Task's title sits below the banner.
        const titleInView = await evaluate(`(() => {
          const field = [...document.querySelectorAll("input, textarea")].find((element) => element.labels?.[0]?.textContent.trim() === "Title");
          const box = field?.getBoundingClientRect();
          const banner = document.querySelector(".task-resolved")?.getBoundingClientRect();
          const body = document.querySelector(".task-editor-body");
          return box && banner && body ? body.scrollTop === 0 && box.top >= banner.bottom && box.bottom <= innerHeight : null;
        })()`);
        assert.equal(titleInView, true);
        report({ kind: "conflict-title-in-view", titleInView });
      }
    }
    const resolved = await session.resolvedConflict();
    report({ kind: "conflict-readback", ...resolved });
    await shot("conflict", "resolved");
    return;
  }
  if (held) {
    await shot("recurrence", "details-ready");
    await click("button", "Recurrence");
    await find("dialog", "Series recurrence");
    await shot("recurrence", "open");
    return;
  }
  await shot("list", "selected", true);
  await shot("editor", "ready", true);
  await shot("details", "ready", true);
  if (candidate) {
    if (compact) {
      await click("button", /^History/);
    } else {
      await click("tab", /^History\b/);
      await shot("history", "tab");
      await click("button", "Open History view");
    }
  } else if (compact) {
    await click("button", /^History/);
  } else {
    await click("tab", /^History\b/);
    await shot("history", "tab");
    await click("button", "Open History view");
  }
  await pause(300);
  await shot("history", compact ? "drill-in" : "full");
  if (!candidate && compact) await assertCompactHistoryHeader();
  if (!candidate && !compact) await assertRecordBesideDetails();
  if (!candidate && compact && theme === "dark") await captureHistoryMenu();
  if (candidate) {
    if (compact) {
      await click("button", fixture.history.task);
      const entry = await find("button", /^Dependencies\b/);
      report({ kind: "target-navigation", from: "editor", screen: "dependencies-entry", role: entry.role, name: entry.name });
      await page.click(entry.node, signal);
    } else {
      await click("button", [/Back to task/i, /Close History/i]);
      await click("tab", /^Dependencies\b/);
    }
    await shot("dependencies", compact ? "drill-in" : "tab");
    await captureDependencyDialog();
    if (compact) await click("button", fixture.history.task);
    await click("button", compact ? "Back to tasks" : "Close details");
    if (compact) {
      const nav = await find("button", "Navigate tasks");
      report({ kind: "target-navigation", from: "dependencies-drill-in", screen: "list", role: nav.role, name: nav.name });
    }
  } else {
    await click("button", ["Back to Task", "Back to Tasks"]);
    if (!(await find("region", "Edit task", false))) await open(fixture.history.task);
    if (compact) await click("button", /^Dependencies\b/);
    else await click("tab", /^Dependencies\b/);
    await shot("dependencies", compact ? "drill-in" : "tab");
    if (compact) await assertDependenciesSection();
    if (compact && theme === "dark") await captureNeighbourMenu();
    if (!compact && theme === "light") await captureNeighbourRows();
    await captureDependencyDialog();
    if (compact) {
      await click("button", "Back to Task");
      await find("region", "Edit task");
      assert.ok(await evaluate(`document.querySelector('[data-option="dependencies"]') !== null`), "A section's Back returns to the editor's overview");
    }
    await click("button", /Back to tasks/i);
    await open("Review the release metrics");
    await shot("recurrence", "entry-gap");
  }
}, async () => {
  pipe.close();
  if (child.exitCode === null && child.signalCode === null) {
    if (candidate) child.kill("SIGTERM");
    else child.stdin.end("close\n");
  }
  const status = await untilAborted(AbortSignal.timeout(4500), () => exit);
  report({ kind: "native-exit", ...status });
  assert.ok(status.exitCode === 0 || (candidate && status.signal === "SIGTERM"));
});
