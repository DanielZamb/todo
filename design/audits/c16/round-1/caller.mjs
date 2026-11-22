import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createContrast } from "../../../../apps/electron/test/auth-visual-metrics.ts";
import { inspectContrast } from "./color-evidence.mjs";

const launch = "Prepare launch notes";
const closed = "Ship the 2.3 hotfix";
const blocked = "Publish the launch post";
const overdue = "Fix broken footer links";
const both = "Write the release checklist";
const energyExamples = [
  [overdue, 478],
  ["Renew SSL certificate", 526],
  ["Audit color contrast in Settings", 574],
  ["Refactor auth middleware", 622],
  ["Draft onboarding email sequence", 670],
  [launch, 700],
  ["Write the release checklist", 700],
  [closed, 622],
];

export function roundOneKeys(key) {
  const keys = { Enter: 13, Escape: 27, ArrowDown: 40, End: 35, Tab: 9 };
  assert.ok(keys[key], `Unknown Round 1 key ${key}`);
  const fields = { key, code: key, windowsVirtualKeyCode: keys[key] };
  return [
    key === "Enter" ? { ...fields, type: "keyDown", text: "\r" } : { ...fields, type: "rawKeyDown" },
    { ...fields, type: "keyUp" },
  ];
}

export function firstPlanningMembership(groups) {
  const seen = new Set();
  return groups.map(({ name, tasks }) => ({ name, tasks: tasks.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }) }));
}

export async function captureRoundOne({ compact, theme, page, signal, session, evaluate, find, click, fill, pause, preferences, report, selectorNode, shot, clipboard, menuOnly, planningOnly }) {
  const title = (task) => `.task-row:has(.task-open[aria-label=${JSON.stringify(`Open ${task}`)}])`;
  const ev = (method, args = {}) => page.command(method, args, signal);
  const press = async (key) => {
    for (const command of roundOneKeys(key)) await ev("Input.dispatchKeyEvent", command);
  };
  const focus = (selector) => selectorNode(selector, selector).then((backendNodeId) => ev("DOM.focus", { backendNodeId }));
  const staticText = (text) => find("StaticText", text);
  const listed = () => evaluate(`Array.from(document.querySelectorAll('.task-row .task-title'), node => node.textContent)`);
  const activeLabel = () => evaluate(`document.activeElement?.getAttribute('aria-label')`);
  const idlePointer = () => ev("Input.dispatchMouseEvent", { type: "mouseMoved", x: 6, y: 2 });
  const measureContrast = (menu) => evaluate(`(${inspectContrast})((${createContrast})(), ${menu})`);

  async function until(label, read, matches) {
    const deadline = Date.now() + 4500;
    let value;
    do {
      value = await read();
      if (matches(value)) return value;
      await pause(60);
    } while (Date.now() < deadline);
    assert.fail(`${label}: ${JSON.stringify(value)}`);
  }

  async function render(expected) {
    return until("Rendered Task set", listed, (actual) =>
      actual.length === expected.length && actual.every((task) => expected.includes(task)));
  }

  async function pressAt(selector, byKeyboard = false) {
    const node = await selectorNode(selector, selector);
    await ev("DOM.scrollIntoViewIfNeeded", { backendNodeId: node });
    const target = (await page.elements(signal)).find((element) => element.node === node);
    assert.ok(target, `No AX target for ${selector}`);
    const box = await evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      const { x, y, width, height } = node.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width/2, y + height/2);
      return { x, y, width, height, fits: x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight, hit: node.contains(hit) };
    })()`);
    assert.ok(box.fits && box.hit, `${target.name} is clipped: ${JSON.stringify(box)}`);
    report({ kind: "checked-target", selector: selector.replace(/\[aria-label=.*?\]/gu, ""), name: target.name.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/giu, "fixture Task id"), role: target.role, ...box });
    if (byKeyboard) {
      await ev("DOM.focus", { backendNodeId: node });
      await press("Enter");
    } else await page.click(node, signal);
  }

  const all = session.publicState.tasks.map(({ title }) => title);
  await render(all);
  await until("Appearance", () => evaluate("document.documentElement.dataset.appearance"), (value) => value === theme);
  const publicOrder = await session.defaultTaskOrder();
  assert.equal(publicOrder.length, all.length);
  assert.deepEqual(publicOrder.map(({ id }) => id), publicOrder.map(({ id }) => id).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
  const order = await evaluate(`Array.from(document.querySelectorAll('.task-group'), group => ({
    name: group.getAttribute('aria-label'),
    rows: Array.from(group.querySelectorAll('.task-row'), row => ({
      id: row.dataset.taskId, title: row.querySelector('.task-title').textContent
    }))
  }))`);
  for (const group of order) {
    const wanted = publicOrder.filter(({ priority }) => priority === group.name).map(({ priority, ...task }) => task);
    assert.deepEqual(group.rows, wanted);
  }
  report({ kind: "same-store-default-order", publicTaskCount: publicOrder.length, groups: order.map(({ name, rows }) => ({ name, titleOrder: rows.map(({ title }) => title) })), matchesPublicIdOrder: true });
  await idlePointer();
  await shot("list", "ready", true);
  const signals = await evaluate(`(${measureRows})()`);
  for (const [name, weight] of energyExamples) assert.equal(signals.rows[name]?.weight, String(weight), name);
  assert.ok(Object.values(signals.rows).every(({ height, gutter, metaCount, overflow }) => height === 58 && (gutter === null || gutter === 10) && metaCount <= 5 && !overflow));
  assert.ok(signals.rows[overdue].shadow.includes("1.5px") && signals.rows[overdue].urgency === "overdue");
  assert.equal(signals.rows[launch].metadata, compact ? "Due Today|Launch|#writing" : "P1|90m|Due Today|Launch|Unblocks 2");
  assert.equal(signals.rows[launch].filledBars, compact ? 0 : 4);
  assert.equal(signals.rows[blocked].outline, "dashed");
  assert.equal(signals.rows[blocked].metadata, compact ? "Due Today|Launch|#writing" : "P2|20m|Due Today|Launch|Blocked · 2");
  assert.equal(signals.rows[both].metadata, compact ? "Due Today|Launch" : "P2|45m|Due Today|Launch|Blocked · 1");
  assert.deepEqual({ blocked: signals.rows[both].blocked, unblocks: signals.rows[both].unblocks, weight: signals.rows[both].weight, outline: signals.rows[both].outline }, { blocked: true, unblocks: true, weight: "700", outline: "dashed" });
  for (const name of [overdue, "Renew SSL certificate"]) {
    const { due } = session.publicState.tasks.find(({ title }) => title === name);
    const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(due.date));
    assert.equal(signals.rows[name].date, `Due ${weekday}`);
  }
  assert.equal(signals.rows[closed].decoration, "line-through");
  assert.deepEqual(signals.groups, ["P1|4 tasks", "P2|5 tasks", "P3|5 tasks", "P4|3 tasks"]);
  assert.equal(signals.total, "17 tasks total");
  if (compact) {
    assert.ok(Object.values(signals.rows).slice(0, 3).every(({ clipped }) => !clipped), "The first three Compact rows fit in the list viewport");
    assert.ok(Object.values(signals.rows).every(({ metaCount, filledBars, priorityVisible, relationVisible }) => metaCount <= 3 && !filledBars && !priorityVisible && !relationVisible));
    assert.equal(signals.compactCount, "Work · 17 tasks");
    const compactHeader = await evaluate(`(() => ({
      order: !!document.querySelector('.task-search-toolbar [aria-label="Task order"]'),
      more: !!document.querySelector('.shell-actions [aria-label="More actions"]'),
      filtersText: getComputedStyle(document.querySelector('.task-filter-label')).display,
      addSize: document.querySelector('.quick-add-trigger').getBoundingClientRect().width,
      addRadius: getComputedStyle(document.querySelector('.quick-add-trigger')).borderRadius
    }))()`);
    assert.deepEqual(compactHeader, { order: false, more: false, filtersText: "none", addSize: 40, addRadius: "50%" });
    report({ kind: "compact-affordances", ...compactHeader });
  } else {
    assert.equal(signals.allCount, "17");
    assert.equal(signals.here, "17 tasks here");
    const { current } = await measureContrast(false);
    assert.equal(current.glyphs, 3);
    assert.equal(current.stroke, "none");
    assert.ok(current.ratio >= 4.5);
    report({ kind: "wide-more-contrast", ...current });
  }
  report({ kind: "row-list-measurement", ...signals });

  if (planningOnly) {
    await capturePlanning("today", "Today");
    await finishShell();
    return;
  }

  for (const selector of [".task-search-field [contenteditable]", ".task-search-toolbar [aria-label='Filters']", ".quick-add-trigger", ...(compact ? [".shell-compact-title"] : [".task-search-toolbar [aria-label='Task order']", ".shell-actions [aria-label='More actions']"])]) {
    const hit = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const {left, right, top, bottom, width, height} = el.getBoundingClientRect();
      return {left, right, top, bottom, width, height, textFits: el.scrollWidth <= el.clientWidth + 1, hit: el.contains(document.elementFromPoint((left+right)/2, (top+bottom)/2))};
    })()`);
    assert.ok(hit?.hit && hit.textFits && hit.left >= 0 && hit.top >= 0 && hit.right <= (compact ? 393 : 1280) && hit.bottom <= (compact ? 426 : 927), `${selector} ${JSON.stringify(hit)}`);
    report({ kind: "toolbar-bounds", selector, ...hit });
  }

  const more = compact ? ".shell-compact-title" : ".shell-more-trigger";
  const menu = compact ? ".shell-compact-menu" : ".shell-more-menu";
  const menuName = compact ? "Navigate tasks" : "More actions";
  await focus(more);
  await menuEvidence("before-enter");
  await evaluate(`(() => {
    const trigger = document.querySelector(${JSON.stringify(more)});
    globalThis.roundOneMenuEvents = [];
    for (const name of ['keydown', 'click']) trigger.addEventListener(name, event => {
      roundOneMenuEvents.push({ type: event.type, key: event.key, detail: event.detail, trusted: event.isTrusted });
    }, { once: true });
  })()`);
  await pressAt(more, true);
  try {
    await until("Navigation menu expanded and focused after Enter", () => evaluate(`document.querySelector(${JSON.stringify(more)}).getAttribute('aria-expanded') === 'true' && Boolean(document.activeElement?.closest(${JSON.stringify(menu)}))`), (value) => value === true);
  } finally {
    await menuEvidence("after-enter");
  }
  await find("menuitem", "Edit Tasks…");
  await find("menuitem", "Import…");
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('${menu} [role=menuitem]'), el => [el.textContent.trim(), el.matches(':disabled,[aria-disabled=true]')]).filter(([name]) => ['Edit Tasks…','Import…','Reconnect'].includes(name))`), [["Edit Tasks…", true], ["Import…", true], ["Reconnect", false]]);
  assert.equal(await evaluate(`document.activeElement?.closest(${JSON.stringify(menu)}) !== null`), true);
  for (const name of ["Edit Tasks…", "Import…"]) {
    const { node: backendNodeId } = await find("menuitem", name);
    await ev("DOM.focus", { backendNodeId });
    assert.equal(await evaluate(`document.activeElement.textContent.trim()`), name);
    await press("Enter");
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(more)}).getAttribute('aria-expanded')`), "true");
    assert.equal(await evaluate(`document.querySelector('[role=dialog]') === null`), true);
    await menuEvidence(`disabled-${name}`);
  }
  await shot("list", compact ? "navigation" : "more", false);
  await press("Escape");
  await until("Menu focus returned", activeLabel, (value) => value === menuName);
  await menuEvidence("after-escape");
  if (menuOnly) return;

  async function menuEvidence(stage) {
    const dom = await evaluate(`(() => ({
      expanded: document.querySelector(${JSON.stringify(more)}).getAttribute('aria-expanded'),
      focus: { tag: document.activeElement.tagName, role: document.activeElement.getAttribute('role'), name: document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim().slice(0, 40) },
      menu: Boolean(document.querySelector('${menu}:not([hidden])')),
      events: globalThis.roundOneMenuEvents ?? []
    }))()`);
    const { nodes } = await ev("Accessibility.getFullAXTree");
    const ax = nodes.filter(({ ignored, role, name }) => !ignored && [menuName, "Edit Tasks…", "Import…", "Reconnect"].includes(name?.value) && ["button", "menu", "menuitem"].includes(role?.value)).map(({ role, name, properties }) => ({
      role: role.value, name: name.value,
      ...Object.fromEntries((properties ?? []).filter(({ name }) => ["expanded", "disabled", "focused"].includes(name)).map(({ name, value }) => [name, value.value])),
    }));
    report({ kind: "more-keyboard", stage, dom, ax });
  }

  const launchRow = title(launch);
  const launchId = await evaluate(`document.querySelector(${JSON.stringify(launchRow)}).getAttribute('data-task-id')`);
  const expectedHash = createHash("sha256").update(launchId).digest("hex");
  async function menuContrast(phase) {
    const { current, restoredOldFill } = await measureContrast(true);
    assert.ok(current.ratio >= 4.5, `Menu id contrast ${current.ratio}:1`);
    assert.ok(restoredOldFill.ratio < 4.5, `Old code background must fail contrast: ${restoredOldFill.ratio}:1`);
    assert.equal(current.background, current.ancestorBackground);
    assert.equal(current.foreground, restoredOldFill.foreground);
    report({ kind: "row-menu-contrast", phase, current, restoredOldFill, oldFillControlFailed: true });
  }
  await focus(`${launchRow} [aria-label=${JSON.stringify(`Task actions for ${launch}`)}]`);
  await press("ArrowDown");
  await find("menuitem", "Copy Task id");
  await menuContrast("at-rest");
  await shot("list", "task-menu-rest", false);
  await press("Escape");
  await focus(`${launchRow} .task-open`);
  await press("Tab");
  assert.equal(await activeLabel(), `Copy Task id ${launchId}`);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.task-row-identity:focus-within code')).visibility`), "visible");
  await press("Enter");
  await staticText("Task id copied");
  await until("Trailing scratch clipboard payload", async () => clipboard().filter((hash) => hash === expectedHash).length, (count) => count === 1);
  await press("Tab");
  assert.equal(await activeLabel(), `Task actions for ${launch}`);
  await press("ArrowDown");
  await find("menuitem", "Copy Task id");
  const visibleId = await evaluate(`(() => {
    const code = document.querySelector('.task-row-menu code');
    const receipt = document.querySelector('.task-row-copy-status:not(:empty)');
    if (!code || !receipt) return null;
    const box = code.getBoundingClientRect();
    const menu = code.closest('.task-row-menu').getBoundingClientRect();
    return { id: code.textContent, visible: getComputedStyle(code).visibility === 'visible' && box.width > 0 && box.left >= menu.left && box.right <= menu.right };
  })()`);
  assert.equal(visibleId?.id, launchId);
  assert.equal(visibleId?.visible, true);
  await menuContrast("copied-live");
  await shot("list", "task-menu", false);
  await press("Enter");
  await until("Menu scratch clipboard payload", async () => clipboard().filter((hash) => hash === expectedHash).length, (count) => count === 2);
  assert.equal(await activeLabel(), `Task actions for ${launch}`);
  report({ kind: "keyboard-copy", task: launch, actions: ["trailing", "menu"], payloadMatchesTask: true, menuIdVisibleDuringReceipt: true, focusReturned: true });
  await until("Copy receipt settled before selection", () => evaluate(`!document.querySelector('.task-row-copy-status:not(:empty)')`), (value) => value === true);

  await pressAt(`${launchRow} .task-open`, false);
  await until("Selected fixture Task", () => evaluate(`document.querySelector('.task-editor [name=title]')?.value`), (value) => value === launch);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(launchRow)}).dataset.selected`), "true");
  await idlePointer();
  await shot("list", "selected", true);
  await click("button", "Back to tasks");
  assert.equal(await activeLabel(), `Open ${launch}`);

  await fill("textbox", /^Search tasks$/i, overdue);
  await render([overdue]);
  await shot("list", "overdue-task", true);
  await pressAt(".task-search-clear", true);
  await render(all);
  assert.equal(await activeLabel(), "Search tasks");

  await fill("textbox", /^Search tasks$/i, "release");
  await until("Text search", listed, (tasks) => tasks.includes(blocked) === false && tasks.includes("Write the release checklist") && tasks.length < all.length);
  await pressAt(".task-search-toolbar [aria-label='Filters']", true);
  await find("dialog", "Filter tasks");
  await fill("textbox", "Filter words", "s:closed");
  await shot("list", "filters", false);
  await press("Enter");
  await render([]);
  await find("button", "Filters, 1 active");
  await until("Filtered empty count", () => evaluate(`document.querySelector('${compact ? ".shell-compact-label small" : ".shell-pulses span"}').textContent`), (value) => value === (compact ? "Work · 0 tasks" : "0 tasks here"));
  if (!compact) assert.equal(await evaluate(`document.querySelector('.shell-nav-row[aria-current="page"] small').textContent`), "17");
  await pressAt(".task-search-clear", true);
  await render([closed]);
  await shot("list", "closed", true);
  await pressAt(".task-clear-filters", true);
  await render(all);

  await fill("textbox", /^Search tasks$/i, blocked);
  await render([blocked]);
  await shot("list", "blocked", true);
  await pressAt(".task-search-clear", true);
  await render(all);
  await fill("textbox", /^Search tasks$/i, both);
  await render([both]);
  await shot("list", "blocked-and-unblocks", true);
  await pressAt(".task-search-clear", true);
  await render(all);
  await chooseOrder("Dependency order");
  await until("Order group", () => evaluate("document.querySelector('.task-group')?.getAttribute('aria-label')"), (value) => value === "Dependency order");
  await render(all);
  await evaluate("document.querySelector('.task-search-result').scrollTo({ top: 0 })");
  await shot("list", "dependency-order", true);
  await chooseOrder("Priority");
  await until("Planning group restored", () => evaluate("document.querySelector('.task-group')?.getAttribute('aria-label')"), (value) => value === "P1");

  const original = await session.mutationState();
  await pressAt(`${launchRow} .task-check`, true);
  await find("button", `Reopen ${launch}`);
  const completed = await session.mutationState();
  assert.equal(completed.version, original.version + 1);
  await pressAt(`${launchRow} .task-check`, true);
  await find("button", `Complete ${launch}`);
  const reopened = await session.mutationState();
  assert.equal(reopened.version, completed.version + 1);
  report({ kind: "row-transitions", task: launch, versions: [original.version, completed.version, reopened.version] });

  for (const [view, name] of [["overdue", "Overdue"], ["today", "Today"]]) {
    await capturePlanning(view, name);
  }
  await finishShell();

  async function capturePlanning(view, name) {
    const { publicView, catalog } = await session.planningReadback(view);
    const expected = firstPlanningMembership(publicView).filter(({ tasks }) => tasks.length > 0);
    assert.deepEqual(catalog.filter(({ task_ids }) => task_ids.length > 0).map(({ name, task_ids }) => ({ name, ids: [...task_ids].sort() })),
      expected.map(({ name, tasks }) => ({ name, ids: tasks.map(({ id }) => id).sort() })));
    if (view === "today") {
      assert.equal(publicView.flatMap(({ tasks }) => tasks).length, 13);
      assert.equal(expected.flatMap(({ tasks }) => tasks).length, 12);
      assert.equal(expected.find(({ tasks }) => tasks.some(({ title }) => title === launch))?.name, "Due today");
    }
    await chooseView(name);
    await render(expected.flatMap(({ tasks }) => tasks.map(({ title }) => title)));
    const observed = await evaluate(`Array.from(document.querySelectorAll('.task-group'), group => ({
      name: group.getAttribute('aria-label'), tasks: Array.from(group.querySelectorAll('.task-row'), row => ({
        id: row.dataset.taskId, title: row.querySelector('.task-title').textContent
      }))
    }))`);
    assert.deepEqual(observed.map(({ name, tasks }) => ({ name, task_ids: tasks.map(({ id }) => id) })), catalog.filter(({ task_ids }) => task_ids.length > 0));
    report({ kind: "planning-membership-order", view, publicMembers: publicView.flatMap(({ tasks }) => tasks).length, uniqueMembers: observed.flatMap(({ tasks }) => tasks).length, agreesWithCatalogIdsInOrder: true,
      groups: observed.map(({ name, tasks }) => ({ name, titleOrder: tasks.map(({ title }) => title) })) });
    await idlePointer();
    await shot("list", view, true);
  }

  async function finishShell() {
    await chooseView("All tasks");
    await render(all);

    if (compact) {
      await pressAt(".shell-compact-title", true);
      await pressAt(".shell-compact-menu [aria-label='Website']", true);
    } else await click("button", "Website 6");
    await find("heading", "Website");
    await render(session.publicState.tasks.filter((task) => task.project === "Website").map(({ title }) => title));
    await shot("list", "project", true);

    await pressAt(".quick-add-trigger", true);
    await find("dialog", "Add task");
    await press("Escape");
    await find("button", "Quick add");
    await until("Quick add focus returned", () => evaluate("document.activeElement?.matches('.quick-add-trigger')"), (value) => value === true);
    await ev("Emulation.clearDeviceMetricsOverride");
    if (compact) {
      // The ordinary capture viewport is emulated. Set the real native size before checking Expand.
      await evaluate("window.todo.setCompact(true)");
      await until("Native Compact width", () => evaluate("innerWidth"), (width) => width === 393);
      await pressAt(".shell-compact-title", true);
      await find("menuitem", "Expand window");
      await pressAt(".shell-compact-menu [aria-label='Expand window']", true);
      await until("Expanded native width", () => evaluate("innerWidth"), (width) => width > 393);
    } else {
      await pressAt(".shell-actions [aria-label='Compact mode']", true);
      await until("Native Compact width", () => evaluate("innerWidth"), (width) => width === 393);
      assert.equal(await activeLabel(), "Navigate tasks");
    }
    report({ kind: "shell-actions", quickAddFocusReturned: true, modeWidth: await evaluate("innerWidth") });
    await preferences(compact ? 393 : 1280, compact ? 426 : 927);
  }

  async function chooseView(name) {
    if (compact) {
      await pressAt(".shell-compact-title", true);
      await pressAt(`.shell-compact-menu [aria-label=${JSON.stringify(name)}]`, true);
    } else {
      await click("button", new RegExp(`^${name} [0-9]+$`, "i"));
    }
  }

  async function chooseOrder(name) {
    if (compact) {
      await pressAt(".shell-compact-title", true);
      await pressAt(`.shell-compact-menu [aria-label=${JSON.stringify(name)}]`, true);
    } else {
      await pressAt(".task-search-toolbar [aria-label='Task order']", true);
      await click("option", name);
    }
  }
}

function measureRows() {
  const box = (node) => node.getBoundingClientRect();
  const rows = Object.fromEntries([...document.querySelectorAll(".task-row")].map((row) => {
    const title = row.querySelector(".task-title");
    const computed = getComputedStyle(row);
    const titleStyle = getComputedStyle(title);
    const meta = row.querySelector(".task-row-meta");
    const metaChildren = [...meta.children].filter((item) => !item.classList.contains("sr-only") && item.getClientRects().length > 0);
    const next = row.nextElementSibling;
    const scroller = box(row.closest(".task-search-result"));
    return [title.textContent, {
      height: box(row).height, gutter: next ? box(next).top - box(row).bottom : null,
      weight: titleStyle.fontWeight, selector: ".task-title", decoration: titleStyle.textDecorationLine,
      outline: computed.outlineStyle, shadow: computed.boxShadow, urgency: row.dataset.urgency,
      blocked: row.hasAttribute("data-blocked"), unblocks: row.hasAttribute("data-unblocks"),
      check: getComputedStyle(row.querySelector(".task-check")).color,
      overflow: meta.scrollWidth > meta.clientWidth + 1,
      titleEllipsis: title.scrollWidth > title.clientWidth,
      clipped: box(row).top < scroller.top || box(row).bottom > scroller.bottom,
      metaCount: metaChildren.length, metadata: metaChildren.map((node) => node.textContent).join("|"),
      filledBars: [...meta.querySelectorAll(".task-energy [data-on]")].filter((bar) => bar.getClientRects().length > 0).length,
      date: meta.querySelector(".task-row-date")?.textContent,
      priorityVisible: metaChildren.some((item) => item.classList.contains("task-priority")),
      relationVisible: metaChildren.some((item) => item.classList.contains("task-relation")),
    }];
  }));
  return {
    rows,
    groups: [...document.querySelectorAll(".task-group-heading")].map((item) => [...item.children].map((child) => child.textContent).join("|")),
    total: document.querySelector(".task-list-total").textContent,
    here: document.querySelector(".shell-pulses span")?.textContent,
    allCount: document.querySelector('.shell-nav-row[aria-current="page"] small')?.textContent,
    compactCount: document.querySelector(".shell-compact-label small")?.textContent,
  };
}
