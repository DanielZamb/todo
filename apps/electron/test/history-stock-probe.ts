import assert from "node:assert/strict";
import { createContrast } from "./auth-visual-metrics.ts";
import { type authWindow, object } from "./auth-window.ts";
import { expectControlRadius } from "./control-token-probe.ts";
import { openHistoryView } from "./history-open.ts";

export const historyCaptures = [
  "history-wide",
  "history-compact-entry",
  "history-compact",
] as const;

export async function probeHistoryNavigation({
  win,
  home,
  mode,
  task,
  draft,
  rows,
  stats,
  report,
}: {
  win: Awaited<ReturnType<typeof authWindow>>;
  home: string;
  mode: "full" | "compact";
  task: { id: string; title: string };
  draft?: string;
  rows: readonly (readonly [
    seq: string,
    label: string,
    refusal: string | null,
  ])[];
  stats: readonly (readonly [label: string, count: string])[];
  report: (fields: object) => void;
}) {
  // Wide reaches History by its tab and the arrow at the end of the tab strip, Compact by the History row of More about
  // this Task (DESIGN.md). The opener is the arrow's name in Wide and the row's in Compact.
  const opener = mode === "compact" ? "History" : "Open History view";
  const openerSelector =
    mode === "compact"
      ? '[data-option="history"]'
      : '[aria-label="Open History view"]';
  const back = mode === "compact" ? "Back to Task" : "Back to Tasks";
  const focus = () =>
    win.evaluate(`[
      document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent.trim(),
      document.activeElement?.matches(":focus-visible"),
      getComputedStyle(document.activeElement).outlineWidth
    ]`);

  if (draft !== undefined) {
    if (mode === "compact") {
      // The row before History, then Tab: the keyboard lands on History with a visible focus ring.
      await win.evaluate(
        `document.querySelector('[data-option="dependencies"]').focus(); true`,
      );
    } else {
      // Choosing the History tab reads the entries; Tab moves from the tab to the arrow beside it.
      await win.click("tab", "History");
      await win.evaluate(
        `document.querySelector('[role="tab"][aria-selected="true"]').focus(); true`,
      );
    }
    await win.key("Tab");
    assert.deepEqual(
      await focus(),
      [opener, true, "2px"],
      `${mode} History entry focus`,
    );
    if (mode === "compact") {
      const height = await win.evaluate(
        "document.activeElement.getBoundingClientRect().height",
      );
      assert.ok(Number(height) >= 46, "Compact drill row height");
      await win.capture(home, "history-compact-entry");
    }
    await win.key(mode === "compact" ? "Space" : "Enter");
  } else {
    await openHistoryView(win, mode);
  }
  await win.find("heading", task.title);
  await win.find("button", back);
  if (draft !== undefined)
    assert.deepEqual(
      await focus(),
      [back, true, "2px"],
      `${mode} History Back focus`,
    );
  const visible = await win.elements();
  assert.ok(
    !visible.some(({ name }) =>
      ["Search tasks", "Edit task", "Save changes", "All tasks"].includes(name),
    ),
    "History hides the mounted planning and editor from accessibility",
  );
  assert.equal(
    await win.evaluate(`(() => {
      const trigger = document.querySelector(${JSON.stringify(openerSelector)});
      trigger?.focus();
      return trigger?.isConnected === true && document.activeElement.classList.contains("history-view-back");
    })()`),
    true,
    "Mounted History opener is unfocusable while viewing History",
  );
  const actualRows = () =>
    win.evaluate(`Array.from(document.querySelectorAll(".history-view .history-records li"), row => [
    row.dataset.seq, row.querySelector("strong")?.textContent, row.querySelector("p")?.textContent ?? null
  ])`);
  await win.find("list", "History entries");
  assert.deepEqual(
    await actualRows(),
    rows,
    `${mode} ${task.title} History rows`,
  );
  assert.deepEqual(
    await win.evaluate(`Array.from(document.querySelectorAll(".history-view .history-records time"), time => [
      time.textContent,
      time.title === new Intl.DateTimeFormat(undefined, {dateStyle: "full", timeStyle: "long"}).format(new Date(time.dateTime)),
    ])`),
    rows.map(() => ["Just now", true]),
    `${mode} History uses relative time and local absolute tooltip`,
  );
  assert.equal(
    await win.evaluate(
      '(/\\d+ · (committed|rejected)/u).test(document.querySelector(".history-view .history-records").textContent)',
    ),
    false,
    "History cards omit raw sequence and outcome text",
  );
  assert.deepEqual(
    await win.evaluate(`Array.from(document.querySelectorAll(".history-stats > div"), stat => [
      stat.querySelector("dt")?.textContent, stat.querySelector("dd")?.textContent
    ])`),
    stats,
    `${mode} History counts and Version`,
  );
  const copy = `Copy Task id ${task.id}`;
  await expectControlRadius(win, `${mode} History`, [back, copy], report);
  const metrics = object(
    await win.evaluate(`(() => {
    const contrast = (${createContrast})();
    const view = document.querySelector(".history-view");
    const style = getComputedStyle(view);
    const back = getComputedStyle(view.querySelector(".history-view-back"));
    return {
      layout: view.dataset.layout,
      text: contrast(back.color, style.backgroundColor),
      ring: contrast(back.outlineColor, style.backgroundColor),
      width: view.clientWidth,
      pageWidth: document.documentElement.clientWidth,
    };
  })()`),
  );
  assert.equal(metrics.layout, mode);
  assert.equal(
    metrics.width,
    metrics.pageWidth,
    "History replaces the planning pane and editor",
  );
  assert.ok(Number(metrics.text) >= 4.5, "History Back text contrast");
  assert.ok(Number(metrics.ring) >= 3, "History Back focus contrast");
  if (draft !== undefined) {
    await win.capture(
      home,
      mode === "full" ? "history-wide" : "history-compact",
    );
    await win.key(mode === "full" ? "Space" : "Enter");
    assert.equal(
      await win.evaluate(
        'document.querySelector(".task-editor [name=title]")?.value',
      ),
      draft,
      `${mode} preserves the dirty editor draft`,
    );
    assert.deepEqual(
      await focus(),
      [opener, true, "2px"],
      `${mode} restores History opener focus`,
    );
  } else {
    await win.click("button", back);
  }
  assert.equal(
    await win.evaluate('document.querySelector(".history-view") === null'),
    true,
  );
  report({
    kind: "history-navigation",
    mode,
    opener,
    back,
    task,
    rows,
    stats,
    metrics,
    keyboard: draft !== undefined,
  });
}
