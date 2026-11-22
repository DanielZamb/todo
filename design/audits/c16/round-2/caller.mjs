import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createContrast } from "../../../../apps/electron/test/auth-visual-metrics.ts";
import { inspectText } from "./color-evidence.mjs";

const launch = "Prepare launch notes";
const draftTitle = "Prepare launch notes for the pilot group";
const KEYS = {
  Enter: [13, "\r"], Escape: [27], ArrowDown: [40], ArrowUp: [38],
  ArrowLeft: [37], ArrowRight: [39], Tab: [9],
};

// One native appearance of the Round 2 journey. `side` is "before" (round 1
// merge) or "after" (the Round 2 head). Both sides take the same named frames;
// a state the older build cannot reach is captured at its nearest equivalent
// and says so in its receipt.
export async function captureRoundTwo({
  side, compact, theme, page, signal, session, evaluate, find, click, fill, pause,
  preferences, report, selectorNode, shot, clipboard, smoke,
}) {
  const after = side === "after";
  const ev = (method, args = {}) => page.command(method, args, signal);
  const press = async (name) => {
    const [code, text] = KEYS[name] ?? assert.fail(`Unknown key ${name}`);
    const fields = { key: name, code: name, windowsVirtualKeyCode: code };
    await ev("Input.dispatchKeyEvent", name === "Enter" ? { ...fields, type: "keyDown", text } : { ...fields, type: "rawKeyDown" });
    await ev("Input.dispatchKeyEvent", { ...fields, type: "keyUp" });
  };
  const focusNode = async (selector) => ev("DOM.focus", { backendNodeId: await selectorNode(selector, selector) });
  const idle = () => ev("Input.dispatchMouseEvent", { type: "mouseMoved", x: 6, y: 2 });
  const active = () => evaluate(`(() => { const n = document.activeElement; return {
    tag: n.tagName.toLowerCase(), name: n.getAttribute("aria-label") || n.getAttribute("name") || n.textContent.trim().slice(0, 40),
    focusVisible: n.matches(":focus-visible") }; })()`);
  const footer = () => evaluate(`document.querySelector(".task-editor-state")?.textContent ?? null`);
  const value = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
  const text = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
  const contrast = createContrast;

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

  await evaluate(`(() => {
    window.__r2 = [];
    window.addEventListener("todo:diagnostic", (event) => {
      const { name, category, input_kind, mode } = event.detail ?? {};
      if (name === "ui.input.observed") window.__r2.push({ id: category?.inventory_id, subtype: category?.subtype, input_kind, mode });
    });
    return true;
  })()`);
  const observed = (subtype) => evaluate(`window.__r2.filter((entry) => entry.subtype === ${JSON.stringify(subtype)}).length`);
  const everything = () => evaluate("window.__r2.length");

  function measureEditor() {
    const q = (selector) => document.querySelector(selector);
    const box = (node) => {
      if (!node || !node.getClientRects().length) return null;
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10 };
    };
    const type = (node) => {
      if (!node) return null;
      const style = getComputedStyle(node);
      return { fontSize: style.fontSize, lineHeight: style.lineHeight, fontWeight: style.fontWeight, letterSpacing: style.letterSpacing, color: style.color };
    };
    const editor = q(".task-editor");
    const groups = Object.fromEntries([...document.querySelectorAll(".task-details section")].map((section) => [section.getAttribute("aria-label"), box(section)]));
    const ordered = Object.entries(groups).filter(([, rect]) => rect).sort((a, b) => a[1].y - b[1].y);
    const gaps = ordered.slice(1).map(([name, rect], index) => [`${ordered[index][0]} to ${name}`, Math.round((rect.y - (ordered[index][1].y + ordered[index][1].height)) * 10) / 10]);
    const title = q(".task-editor [name=title]");
    const body = q(".task-editor-body");
    const foot = q(".task-editor-foot") ?? q(".task-editor footer");
    const state = q(".task-editor-state");
    const record = q(".task-editor-record") ?? q(".task-identity");
    return {
      editor: box(editor),
      heading: box(q(".task-editor-heading") ?? q(".task-editor header")),
      context: { box: box(q(".task-editor-context")), type: type(q(".task-editor-context")) },
      title: { box: box(title), type: type(title), rows: title?.rows ?? null },
      description: { box: box(q(".task-editor [name=description]")), type: type(q(".task-editor [name=description]")) },
      groups, gapsBetweenGroups: Object.fromEntries(gaps),
      rowMinHeight: q(".task-details dl > div") ? getComputedStyle(q(".task-details dl > div")).minHeight : null,
      sectionLabel: type(q(".task-details section[data-group=Details] h3") ?? q(".task-details h3")),
      label: type(q(".task-details dt")),
      value: type(q(".task-details dd")),
      record: { box: box(record), code: q(".task-editor .task-identity code")?.textContent ?? null },
      footer: { box: box(foot), state: state?.textContent ?? null, stateType: type(state), save: box(foot?.querySelector("button[type=submit]")),
        cancel: box([...(foot?.querySelectorAll("button") ?? [])].find((button) => button.textContent.trim() === "Cancel")),
        hairline: foot ? getComputedStyle(foot).boxShadow : null },
      body: body ? { scrollTop: body.scrollTop, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight } : null,
      view: editor?.dataset.view ?? null,
    };
  }
  const measure = async (state) => report({ kind: "editor-geometry", side, state, layout: compact ? "compact" : "wide", theme, ...(await evaluate(`(${measureEditor})()`)) });

  let taskName = launch;
  async function openEditor() {
    await click("button", `Open ${taskName}`);
    if (after && compact) await find("heading", "What do you want to change?");
    else await find("textbox", /^Title$/i);
    await idle();
  }
  async function backToList() {
    await click("button", "Back to tasks");
    await find("button", `Open ${taskName}`);
  }

  // Compact before Round 2 starts on tabs. After Round 2 it starts on the question.
  async function openField(name) {
    if (after && compact) await click("button", name);
    else if (compact) await click("tab", name);
  }
  async function nextField(name) {
    if (after && compact) await click("button", name);
    else if (compact) await click("tab", name);
  }
  async function leaveField() {
    if (after && compact) await press("Escape");
  }

  async function save(version) {
    await click("button", /^Save changes$/i);
    await until("Saved footer", footer, (state) => state === `Saved · Version ${version}`);
    const fields = await session.taskFields();
    assert.equal(fields.version, version);
    return fields;
  }

  // ---- Copy feedback on the list: one confirmation, one announcement. ----
  const launchRow = `.task-row:has(.task-open[aria-label=${JSON.stringify(`Open ${launch}`)}])`;
  async function copyStates() {
    const id = await evaluate(`document.querySelector(${JSON.stringify(launchRow)}).getAttribute("data-task-id")`);
    const digest = createHash("sha256").update(id).digest("hex");
    const trigger = `${launchRow} [aria-label=${JSON.stringify(`Task actions for ${launch}`)}]`;
    const seen = () => clipboard().filter((hash) => hash === digest).length;
    const before = seen();
    const statusProbe = () => evaluate(`(() => {
      const rows = document.querySelector(${JSON.stringify(launchRow)});
      const live = [...rows.querySelectorAll('[role="status"]')];
      const menu = document.querySelector(".task-row-menu");
      const visible = (node) => {
        if (!node || !node.getClientRects().length) return false;
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        if (style.visibility !== "visible" || style.clipPath !== "none" || rect.width <= 2 || rect.height <= 2) return false;
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return Boolean(hit && node.contains(hit));
      };
      const copies = [...document.querySelectorAll(".task-row-copy-status, .task-row-menu-copy-status")]
        .filter((node) => node.textContent === "Task id copied");
      const code = menu?.querySelector("code");
      const box = (node) => { if (!node) return null; const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; };
      return {
        liveRegions: live.length, liveTexts: live.map((node) => node.textContent),
        copies: copies.map((node) => ({ cls: node.className, ariaHidden: node.getAttribute("aria-hidden"), visible: visible(node), role: node.getAttribute("role") })),
        visibleConfirmations: copies.filter(visible).length,
        menuOpen: Boolean(menu), menuBox: box(menu), codeText: code?.textContent ?? null, codeBox: box(code),
        menuLive: menu ? [...menu.querySelectorAll('[role="status"]')].length : 0,
      };
    })()`);
    const colors = () => evaluate(`(() => {
      const c = (${contrast})();
      return [".task-row-menu-copy-status:not(:empty)", ".task-row-copy-status:not(:empty)"].map((selector) => (${inspectText})(c, selector)).filter(Boolean);
    })()`);
    await evaluate(`(() => {
      const target = document.querySelector(${JSON.stringify(`${launchRow} .task-row-actions`)});
      window.__r2live = [];
      new MutationObserver(() => window.__r2live.push([...target.querySelectorAll('[role="status"]')].map((node) => node.textContent)))
        .observe(target, { subtree: true, childList: true, characterData: true });
      return true;
    })()`);

    // Menu open: copy by keyboard from inside the menu.
    await focusNode(trigger);
    await press("ArrowDown");
    await find("menuitem", "Copy Task id");
    await press("Enter");
    await until("Copied in the open menu", () => evaluate(`document.body.innerText.includes("Task id copied")`), Boolean);
    const open = await statusProbe();
    const openColors = await colors();
    await shot("list", "copy-menu-open", false);
    await until("Menu payload", async () => seen() - before, (count) => count === 1);
    report({ kind: "copy-feedback", side, state: "menu-open", expectedId: id, probe: open, colors: openColors });
    if (after) {
      assert.equal(open.liveRegions, 1);
      assert.equal(open.menuLive, 0);
      assert.equal(open.visibleConfirmations, 1);
      assert.equal(open.codeText, id);
      for (const entry of openColors) assert.ok(entry.unmodeled || entry.ratio >= 4.5, `Copy confirmation contrast ${JSON.stringify(entry)}`);
    }
    await press("Escape");
    const focus = await until("Focus on the trigger", active, ({ name }) => name === `Task actions for ${launch}`);
    const closedNow = await statusProbe();
    const transitions = await evaluate("window.__r2live");
    report({ kind: "copy-feedback", side, state: "menu-closing", focus, probe: closedNow, liveMutations: transitions });
    await until("Receipt settled", () => evaluate(`!document.body.innerText.includes("Task id copied")`), Boolean, 3500);

    // Menu closed: copy from the row's own control, then close nothing.
    await evaluate("window.__r2live = []; true");
    await focusNode(`${launchRow} .task-open`);
    await press("Tab");
    assert.equal((await active()).name, `Copy Task id ${id}`);
    await press("Enter");
    await until("Copied in the row", () => evaluate(`document.body.innerText.includes("Task id copied")`), Boolean);
    const closed = await statusProbe();
    const closedColors = await colors();
    await shot("list", "copy-menu-closed", false);
    await until("Row payload", async () => seen() - before, (count) => count === 2);
    report({ kind: "copy-feedback", side, state: "menu-closed", expectedId: id, probe: closed, colors: closedColors });
    if (after) {
      assert.equal(closed.liveRegions, 1);
      assert.equal(closed.visibleConfirmations, 1);
      for (const entry of closedColors) assert.ok(entry.unmodeled || entry.ratio >= 4.5, `Copy confirmation contrast ${JSON.stringify(entry)}`);
    }
    await until("Receipt settled again", () => evaluate(`!document.body.innerText.includes("Task id copied")`), Boolean, 3500);
    // Menu open then closed while the confirmation is alive: the live region
    // text changes once to the message, and never again when the menu closes.
    await evaluate("window.__r2live = []; true");
    await focusNode(trigger);
    await press("ArrowDown");
    await find("menuitem", "Copy Task id");
    await press("Enter");
    await until("Copied again", () => evaluate(`document.body.innerText.includes("Task id copied")`), Boolean);
    await press("Escape");
    await until("Focus on the trigger again", active, ({ name }) => name === `Task actions for ${launch}`);
    const announced = (await evaluate("window.__r2live")).filter((texts) => texts.includes("Task id copied")).length;
    const distinct = (await evaluate("window.__r2live")).filter((texts, index, all) => index === 0 || JSON.stringify(texts) !== JSON.stringify(all[index - 1])).filter((texts) => texts.includes("Task id copied")).length;
    report({ kind: "copy-announcement", side, mutationsWithMessage: announced, distinctChangesWithMessage: distinct });
    if (after) assert.equal(distinct, 1, "One announcement across open and close");
    await until("Receipt settled last", () => evaluate(`!document.body.innerText.includes("Task id copied")`), Boolean, 3500);
  }

  // ---- The editor. ----
  async function editorJourney() {
    await openEditor();
    const id = await text(".task-editor .task-identity code");
    report({ kind: "editor-id", side, id, record: await evaluate(`(() => { const n = document.querySelector(".task-editor-record, .task-identity"); const r = n?.getBoundingClientRect(); return { present: Boolean(n), width: r?.width ?? 0 }; })()`) });
    if (after) {
      const rest = await evaluate(`(() => {
        const editor = document.querySelector(".task-editor");
        const title = document.querySelector(".task-editor [name=title]");
        const labels = [...document.querySelectorAll(".task-details dt")].map((node) => node.textContent);
        const when = [...document.querySelectorAll('.task-details [data-field="when"] dd')].map((node) => node.textContent);
        const version = document.querySelector(".task-version");
        const buttons = [...document.querySelectorAll(".task-editor button")].map((node) => (node.getAttribute("aria-label") || node.textContent).trim());
        const rowText = (field) => document.querySelector('.task-details [data-field="' + field + '"] dd')?.textContent ?? null;
        const attachments = document.querySelector('.task-details [data-field="attachments"] dd');
        const section = attachments?.closest("section");
        const trigger = document.querySelector('.task-editor-heading [data-slot="menu-trigger"]');
        const record = document.querySelector(".task-editor-record");
        const options = [...document.querySelectorAll(".task-editor-ask-option, .task-editor-drill")];
        const lastOption = options.at(-1);
        return {
          regionFocused: document.activeElement === editor, titleFocused: document.activeElement === title,
          versionText: version?.textContent, versionVisible: version ? [...version.childNodes].filter((n) => !(n instanceof Element && n.classList.contains("sr-only"))).map((n) => n.textContent).join("") : null,
          externalIdRow: labels.includes("External id"), when, buttons,
          recurrence: rowText("recurrence"), attachments: rowText("attachments"),
          attachmentsLeftEdge: attachments && section ? Math.round(attachments.getBoundingClientRect().x - section.getBoundingClientRect().x) : null,
          menuRight: trigger ? Math.round(innerWidth - trigger.getBoundingClientRect().right) : null,
          recordCount: document.querySelectorAll(".task-editor-record").length,
          recordBelowOptions: record && lastOption ? record.getBoundingClientRect().top >= lastOption.getBoundingClientRect().bottom : null };
      })()`);
      const longDate = (day) => new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
      const look = await evaluate(`(() => {
        const color = (value) => { const probe = document.createElement("i"); probe.style.color = value; document.body.append(probe); const out = getComputedStyle(probe).color; probe.remove(); return out; };
        const save = document.querySelector(".task-editor-foot button[type=submit]");
        const cards = [...document.querySelectorAll(".task-editor-ask-option")].map((node) => node.getBoundingClientRect().height);
        return { saveColor: save ? getComputedStyle(save).color : null, saveAriaDisabled: save?.getAttribute("aria-disabled"), saveDimmed: save?.hasAttribute("data-disabled"),
          foreground: color("var(--foreground)"), muted: color("var(--muted-foreground)"), cardHeights: cards };
      })()`);
      report({ kind: "editor-rest-look", ...look });
      assert.equal(look.saveColor, look.foreground, "Save reads in the foreground colour at rest");
      assert.equal(look.saveAriaDisabled, "true");
      assert.equal(look.saveDimmed, false);
      if (compact) assert.ok(look.cardHeights.length === 9 && look.cardHeights.every((height) => height === 64), `Option cards are 64px: ${look.cardHeights}`);
      report({ kind: "editor-rest-checks", ...rest });
      assert.equal(rest.regionFocused, true, "Opening focuses the editor region");
      assert.equal(rest.titleFocused, false, "The title is not focused on open");
      assert.equal(rest.versionText, "open · Version 2");
      assert.equal(rest.versionVisible, "Version 2");
      assert.equal(rest.externalIdRow, false, "An empty External id is not drawn");
      assert.ok(!rest.buttons.includes("Cancel"), "The footer has no Cancel");
      assert.equal(rest.recurrence, "Once", "Recurrence reads Once");
      assert.equal(rest.attachments, "None", "Empty Attachments read None");
      assert.ok(rest.attachmentsLeftEdge <= 1, `Empty Attachments sit at the left edge: ${rest.attachmentsLeftEdge}`);
      assert.equal(rest.recordCount, 1, "One Task id record");
      if (compact) {
        assert.ok(rest.menuRight <= 24, `The ... menu sits at the right edge of the bar: ${rest.menuRight}px`);
        assert.equal(rest.recordBelowOptions, true, "The record is at the end of the overview");
      }
      assert.deepEqual(rest.when, [longDate(session.publicState.day), `${longDate(session.publicState.day)} at 10:00 AM`]);
    }
    await measure("rest");
    await shot("editor", "rest", true);
    if (after && !compact) {
      // Candidate 16's record: muted 11px code, a 28px icon-only Copy (shell.css:1538-1557).
      await evaluate(`document.querySelector(".task-editor-record").scrollIntoView({ block: "end" }); true`);
      await idle();
      const record = await evaluate(`(() => {
        const node = document.querySelector(".task-editor-record");
        const code = node.querySelector("code");
        const copy = node.querySelector("button");
        const box = (n) => { const { width, height } = n.getBoundingClientRect(); return [Math.round(width * 10) / 10, Math.round(height * 10) / 10]; };
        const prior = node.previousElementSibling ?? node.parentElement.querySelector("form");
        const probe = document.createElement("i"); probe.style.color = "var(--muted-foreground)"; document.body.append(probe);
        const muted = getComputedStyle(probe).color; probe.remove();
        return { codeSize: getComputedStyle(code).fontSize, codeColor: getComputedStyle(code).color, muted, copy: box(copy), copyText: copy.textContent.trim(),
          copyName: copy.getAttribute("aria-label"), copyTitle: copy.getAttribute("title"), marginTop: getComputedStyle(node).marginTop, id: code.textContent };
      })()`);
      report({ kind: "editor-record", ...record });
      assert.equal(record.codeSize, "11px");
      assert.equal(record.codeColor, record.muted, "The id reads in the muted foreground");
      assert.deepEqual(record.copy, [28, 28]);
      assert.equal(record.copyText, "", "Copy is icon only");
      assert.equal(record.copyName, `Copy Task id ${record.id}`);
      assert.equal(record.copyTitle, "Copy Task id");
      assert.equal(record.marginTop, "40px");
      await measure("record");
      await shot("editor", "record", true);
      await evaluate(`document.querySelector(".task-editor-body").scrollTo({ top: 0 }); true`);
    }

    // A focused field.
    if (after && compact) await openField("Description");
    else if (compact) await click("tab", "Description");
    await click("textbox", /^Description$/i);
    await idle();
    await measure("focused");
    await shot("editor", "focused", true);

    // A dirty draft: the title of candidate 16's draft frame.
    if (after && compact) await nextField("Title");
    else if (compact) await click("tab", "Title");
    await fill("textbox", /^Title$/i, draftTitle);
    if (after) await until("Unsaved footer", footer, (state) => state === "Unsaved changes · ⌘S");
    if (after && compact) {
      const history = await evaluate(`[...document.querySelectorAll(".task-editor .task-history-trigger")].filter((node) => node.getClientRects().length).length`);
      report({ kind: "drill-history-row", visible: history });
      assert.equal(history, 0, "A drilled Compact field is shown alone: no History row");
    }
    await measure("dirty");
    await shot("editor", "dirty", true);
    assert.equal(await value(".task-editor [name=title]"), draftTitle);
    if (after) {
      // Closing never drops a draft silently: Escape and the back button park it.
      const reopened = async (via) => {
        await find("button", `Open ${launch}`);
        await openEditor();
        const state = { via, footer: await footer(), title: await value(".task-editor [name=title]") };
        report({ kind: "close-keeps-draft", ...state });
        assert.equal(state.footer, "Unsaved changes · ⌘S", `${via} keeps the draft`);
        assert.equal(state.title, draftTitle);
      };
      if (compact) await press("Escape");
      await press("Escape");
      await reopened("Escape");
      if (compact) {
        await openField("Title");
        await evaluate(`document.querySelector('.task-editor [name=title]')?.focus(); true`);
      }
      await click("button", "Back to tasks");
      await reopened("Back to tasks");
      if (compact) {
        await openField("Title");
        await fill("textbox", /^Title$/i, draftTitle);
      }
      // Escape in an open menu closes the menu only, not the editor.
      // The snapshot is taken first and reported before any assertion reads it, so a
      // failure always carries what the page held: every role=menu element (and
      // whether it is the editor's own, hidden or visible), the editor's own trigger,
      // the editor's data-view, and the focused element.
      const menuSnapshot = () => evaluate(`(() => {
        const editor = document.querySelector(".task-editor");
        const trigger = document.querySelector('.task-editor-heading [data-slot="menu-trigger"]');
        const shown = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
        const focus = document.activeElement;
        return {
          editorOpen: editor !== null,
          view: editor?.getAttribute("data-view") ?? null,
          trigger: trigger ? { expanded: trigger.getAttribute("aria-expanded"), popupOpen: trigger.hasAttribute("data-popup-open") } : null,
          menus: [...document.querySelectorAll('[role="menu"]')].map((node) => ({
            id: node.id || null, label: node.getAttribute("aria-label"), className: String(node.className).slice(0, 80),
            parent: node.parentElement ? node.parentElement.tagName.toLowerCase() + "." + String(node.parentElement.className).slice(0, 40) : null,
            hiddenAttribute: node.hasAttribute("hidden"), shown: shown(node),
            inEditor: Boolean(editor?.contains(node)), own: node.textContent.includes("Discard changes") })),
          active: { tag: focus.tagName.toLowerCase(), name: focus.getAttribute("aria-label") || focus.getAttribute("name") || focus.textContent.trim().slice(0, 40),
            inEditor: Boolean(editor?.contains(focus)), inMenu: Boolean(focus.closest('[role="menu"]')) },
        };
      })()`);
      // One Escape closes the open menu and nothing behind it: not the drilled
      // field, not the editor. It is sent three ways, because the editor's own
      // Escape shortcut also hears the key while focus is still on the trigger:
      //   immediate  the moment the trigger reports the menu open (the window a
      //              real run can hit; `windowHit` records whether it did),
      //   trigger    focus put back on the trigger while the menu is open, which
      //              is the window held open on purpose (skipped, and said so, if
      //              the menu closes by itself on that focus change),
      //   focused    after focus has reached the menu, the way a person does it.
      const menuIsOpen = (state) => state.trigger?.expanded === "true" && state.menus.some((menu) => menu.own && menu.shown);
      const escapeInMenu = async (variant) => {
        const { view: viewBefore } = await menuSnapshot();
        await click("button", "Task actions");
        let before = await until(`Menu open (${variant})`, menuSnapshot, variant === "focused" ? (state) => menuIsOpen(state) && state.active.inMenu : menuIsOpen);
        if (variant === "trigger") {
          await focusNode('.task-editor-heading [data-slot="menu-trigger"]');
          before = await menuSnapshot();
          if (!menuIsOpen(before) || before.active.inMenu) {
            report({ kind: "escape-in-menu-skipped", variant, compact, ...before });
            // Nothing is pressed when the menu already closed: an Escape then would act on the drill.
            if (before.menus.some((menu) => menu.shown)) {
              await press("Escape");
              await until("Menu closed (skipped trigger variant)", menuSnapshot, (state) => !state.menus.some((menu) => menu.shown));
            }
            return;
          }
        }
        await press("Escape");
        report({ kind: "escape-in-menu-before", variant, compact, windowHit: !before.active.inMenu, viewBefore, ...before });
        assert.equal(before.trigger?.expanded, "true", `${variant}: the editor's own trigger is expanded while its menu is open`);
        let after;
        try {
          after = await until(`Menu closed (${variant})`, menuSnapshot, (state) => state.trigger?.expanded === "false" && !state.menus.some((menu) => menu.shown && (menu.inEditor || menu.own)));
        } catch (error) {
          report({ kind: "escape-in-menu-after", variant, compact, closed: false, ...(await menuSnapshot()) });
          throw error;
        }
        report({ kind: "escape-in-menu-after", variant, compact, closed: true, ...after });
        assert.equal(after.view, viewBefore, `${variant}: one Escape closes the menu only, the view stays where it was`);
        assert.equal(after.editorOpen, true, `${variant}: Escape in the menu does not close the editor`);
        report({ kind: "escape-in-menu", variant, editorStillOpen: after.editorOpen, viewBefore, viewAfter: after.view, windowHit: !before.active.inMenu });
      };
      await escapeInMenu("immediate");
      await escapeInMenu("trigger");
      await escapeInMenu("focused");
      // Discard changes is the one explicit drop; Copy Task id shares one confirmation path.
      await click("button", "Task actions");
      await find("menuitem", "Discard changes");
      const menu = await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map((node) => [node.textContent.trim().replace(/Task id copied$/, ""), node.getAttribute("aria-disabled") === "true" || node.hasAttribute("data-disabled")])`);
      report({ kind: "discard-menu", items: menu });
      assert.deepEqual(menu, [["Complete task", true], ["Cancel task", true], ["Copy Task id", false], ["Discard changes", false]]);
      const danger = await evaluate(`(() => { const item = [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim() === "Discard changes");
        const probe = document.createElement("i"); probe.style.color = "var(--menu-danger)"; document.body.append(probe); const expected = getComputedStyle(probe).color; probe.remove();
        return { colour: getComputedStyle(item).color, expected }; })()`);
      report({ kind: "discard-danger", ...danger });
      assert.equal(danger.colour, danger.expected, "Discard changes uses the danger text colour");
      const label = await evaluate(`document.querySelector('[data-slot="menu-group-label"]')?.textContent ?? null`);
      report({ kind: "menu-version-label", compact, label });
      assert.equal(label, compact ? "Version 2" : null, "Compact shows the Version in the Task actions menu");
      await click("menuitem", "Copy Task id");
      await until("Copied from the menu", () => evaluate(`document.body.innerText.includes("Task id copied")`), Boolean);
      const copied = await evaluate(`({ live: [...document.querySelectorAll('.task-editor [role="status"]')].filter((node) => node.textContent === "Task id copied").length,
        inMenu: document.querySelector(".task-editor-menu-status")?.textContent, menuLive: document.querySelectorAll('[role="menu"] [role="status"]').length })`);
      report({ kind: "editor-menu-copy", ...copied });
      assert.deepEqual(copied, { live: 1, inMenu: "Task id copied", menuLive: 0 });
      await click("menuitem", "Discard changes");
      await find("button", `Open ${launch}`);
      await until("Focus on the opener", active, ({ name }) => name === `Open ${launch}`);
      await openEditor();
      assert.equal(await footer(), "Saved · Version 2");
      assert.equal(await value(".task-editor [name=title]"), launch);
      report({ kind: "discard-drops-draft", footer: await footer(), title: await value(".task-editor [name=title]") });
      if (compact) {
        await openField("Description");
        await nextField("Title");
      }
    } else {
      await fill("textbox", /^Title$/i, launch);
    }

    if (after) {
      // Compact Back lands on the option of the last field visited.
      if (compact) {
        await leaveField();
        await until("Back focus", active, ({ name }) => name === "Title");
        assert.equal((await active()).focusVisible, true);
        report({ kind: "compact-back-focus", focus: await active() });
        await shot("editor", "back", true);
        await openField("Priority");
      }
      // Details: an active Priority picker, one edit per press.
      const before = await observed("editPriority");
      await until("Priority radio", () => evaluate(`document.querySelector('.task-editor [role="radio"][data-priority="P1"][aria-checked="true"]') !== null`), Boolean);
      await focusNode('.task-editor [role="radio"][data-priority="P1"]');
      await press("ArrowRight");
      await until("P2 checked", () => evaluate(`document.querySelector('.task-editor [role="radio"][data-priority="P2"]')?.getAttribute("aria-checked")`), (checked) => checked === "true");
      await until("Dirty by Priority", footer, (state) => state === "Unsaved changes · ⌘S");
      report({ kind: "interaction-observer", observedEvents: await everything(), editPriority: await observed("editPriority") - before });
      if ((await everything()) > 0) assert.equal((await observed("editPriority")) - before, 1, "One editPriority Interaction for one press");
      await idle();
      await measure("picker-active");
      await shot("details", "picker-active", true);
      await press("ArrowLeft");
      await until("Saved again", footer, (state) => state === "Saved · Version 2");

      // Energy: set, clear by pressing the checked step, set, each one edit; saved with the Version.
      if (compact) await nextField("Energy");
      const energyBefore = await observed("editEnergy");
      await click("radio", "Energy 2");
      await until("Energy 2", () => evaluate(`document.querySelector('.task-editor [aria-label="Energy 2"]')?.getAttribute("aria-checked")`), (checked) => checked === "true");
      if ((await everything()) > 0) assert.equal((await observed("editEnergy")) - energyBefore, 1, "One editEnergy Interaction for one press");
      let fields = await save(3);
      assert.equal(fields.energy, 2);
      const afterSave = await active();
      report({ kind: "save-focus", focus: afterSave });
      assert.equal(afterSave.name, "Save changes", "Save keeps focus after saving");
      await measure("saved");
      await shot("editor", "saved", true);
      const clearBefore = await observed("editEnergy");
      await click("radio", "Energy 2");
      await until("Energy cleared", () => evaluate(`document.querySelectorAll('.task-editor [role="radiogroup"][aria-label="Energy"] [aria-checked="true"]').length`), (count) => count === 0);
      if ((await everything()) > 0) assert.equal((await observed("editEnergy")) - clearBefore, 1, "One editEnergy Interaction for the clearing press");
      fields = await save(4);
      assert.equal(fields.energy, null);
      await click("radio", "Energy 4");
      fields = await save(5);
      assert.equal(fields.energy, 4);
      report({ kind: "energy-writes", side, versions: [3, 4, 5], energies: [2, null, 4], priority: fields.priority });
      if (compact) {
        await leaveField();
        await until("Back focus after Energy", active, ({ name }) => name === "Energy");
      }
    } else {
      // The older editor has no pickers; its nearest states are Details below the form and a saved title.
      await evaluate(`document.querySelector(".task-details")?.scrollIntoView({ block: "start" }); true`);
      await idle();
      await measure("picker-active");
      await shot("details", "picker-active", true);
      await evaluate(`document.querySelector(".task-editor")?.querySelector("form")?.scrollIntoView({ block: "start" }); true`);
      taskName = `${launch} v2`;
      await fill("textbox", /^Title$/i, taskName);
      await click("button", /^Save changes$/i);
      await find("StaticText", "Saved");
      await measure("saved");
      await shot("editor", "saved", true);
    }
  }

  async function resizeSurvival() {
    // The real window, not the emulated viewport: Wide to Compact to Wide to Compact, one draft.
    await fill("textbox", /^Title$/i, draftTitle);
    await ev("Emulation.clearDeviceMetricsOverride");
    await evaluate("window.todo.setCompact(true)");
    await until("Native Compact width", () => evaluate("innerWidth"), (width) => width === 393);
    await until("Compact overview", () => evaluate(`document.querySelector(".task-editor")?.dataset.view`), (view) => view === "overview");
    assert.equal(await value(".task-editor [name=title]"), draftTitle);
    assert.equal(await footer(), "Unsaved changes · ⌘S");
    await click("button", "Priority");
    await until("Priority drill", () => evaluate(`document.querySelector(".task-editor")?.dataset.view`), (view) => view === "field");
    await evaluate("window.todo.setCompact(false)");
    await until("Native Wide width", () => evaluate("innerWidth"), (width) => width > 393);
    await until("Wide view", () => evaluate(`document.querySelector(".task-editor")?.dataset.view`), (view) => view === "wide");
    assert.equal(await value(".task-editor [name=title]"), draftTitle);
    await evaluate("window.todo.setCompact(true)");
    await until("Compact again", () => evaluate("innerWidth"), (width) => width === 393);
    await until("Drill kept", () => evaluate(`[document.querySelector(".task-editor")?.dataset.view, document.querySelector(".task-editor-nav [aria-current]")?.textContent]`), ([view, current]) => view === "field" && current === "Priority");
    assert.equal(await value(".task-editor [name=title]"), draftTitle);
    await press("Escape");
    await until("Opener focus", active, ({ name }) => name === "Priority");
    assert.equal(await footer(), "Unsaved changes · ⌘S");
    report({ kind: "resize-survival", side, draftKept: true, drillKept: true, openerFocus: await active() });
    await evaluate("window.todo.setCompact(false)");
    await until("Native Wide width again", () => evaluate("innerWidth"), (width) => width > 393);
    await preferences(1280, 927);
    await until("Emulated Wide", () => evaluate("innerWidth"), (width) => width === 1280);
    await press("Escape");
    await find("button", `Open ${launch}`);
  }

  await find("button", `Open ${launch}`);
  await idle();
  if (!smoke) await copyStates();
  await editorJourney();
  if (after && !compact && !smoke) {
    // Leave Wide with an open editor and a draft, then resize.
    await resizeSurvival();
  } else if (!smoke) {
    await backToList();
  }
}
