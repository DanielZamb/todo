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
  created,
  content = [],
  reverts = [],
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
  // Wide's stats end with the Task's Created date, drawn in the viewer's own format (fix round 1, R1): the Task's created_at.
  created?: string;
  // What an entry says beyond its label (R1): a field's name and what its value reads, in the entry of that sequence.
  content?: readonly (readonly [seq: string, field: string, text: string])[];
  // The entries that offer Revert, drawn disabled with the reason (the server's revert has no caller yet).
  reverts?: readonly string[];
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
  if (mode === "compact") {
    assert.ok(
      !visible.some(({ name }) =>
        ["Search tasks", "Edit task", "Save changes", "All tasks"].includes(
          name,
        ),
      ),
      "Compact History hides the mounted planning and editor from accessibility",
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
  } else {
    // Wide (candidate 16's history/full): the record takes the main pane, the list is hidden under it, and the Task's
    // details stay on the right with the History tab on show, so the arrow that opened the view is still there to use.
    assert.ok(
      !visible.some(({ name }) => ["Search tasks", "All tasks"].includes(name)),
      "Wide History hides the list from accessibility",
    );
    assert.ok(
      visible.some(({ name }) => name === "Edit task") &&
        visible.some(({ name }) => name === "Save changes"),
      "Wide History keeps the Task's details beside the record",
    );
    assert.deepEqual(
      await win.evaluate(`(() => {
        const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
        const record = box(".shell-record .history-view");
        const detail = box(".shell-detail");
        const pane = document.querySelector(".shell-pane");
        return [
          document.querySelector('.task-detail-tabs [role="tab"][aria-selected="true"]')?.textContent,
          Boolean(record && detail && record.right <= detail.left + 1),
          Boolean(detail && detail.width > 0),
          pane?.hidden === true,
        ];
      })()`),
      ["History", true, true, true],
      "Wide History: the History tab is on show, the record is left of the details, the list is hidden",
    );
    assert.equal(
      await win.evaluate(`(() => {
        const trigger = document.querySelector(${JSON.stringify(openerSelector)});
        trigger?.focus();
        const usable = document.activeElement === trigger;
        document.querySelector(".history-view-back")?.focus();
        return usable && document.activeElement.classList.contains("history-view-back");
      })()`),
      true,
      "Wide History: the opener beside the record stays usable, and Back takes focus again",
    );
  }
  const actualRows = () =>
    win.evaluate(`Array.from(document.querySelectorAll(".history-view .history-records li"), row => [
    row.dataset.seq, row.querySelector("strong")?.textContent, row.querySelector("p:not([class])")?.textContent ?? null
  ])`);
  await win.find("list", "History entries");
  assert.deepEqual(
    await actualRows(),
    rows,
    `${mode} ${task.title} History rows`,
  );
  // Fix round 1, R1: every entry says who did it, what it set or changed (a changed value shows what it was, struck through),
  // and offers Revert disabled with the reason when it can be reverted.
  assert.deepEqual(
    await win.evaluate(`Array.from(document.querySelectorAll(".history-view .history-records li"), row =>
      /^by \\S+/.test(row.querySelector(".history-actor")?.textContent ?? "")
    )`),
    rows.map(() => true),
    `${mode} History entries name who did them`,
  );
  for (const [seq, field, text] of content)
    assert.equal(
      await win.evaluate(`(() => {
        const row = document.querySelector('.history-view .history-records li[data-seq="${seq}"]');
        const line = Array.from(row?.querySelectorAll(".history-changes > div") ?? [])
          .find(line => line.querySelector("dt")?.textContent === ${JSON.stringify(field)});
        return line?.querySelector("dd")?.textContent.includes(${JSON.stringify(text)}) ?? false;
      })()`),
      true,
      `${mode} History entry ${seq} says ${field} ${text}`,
    );
  assert.deepEqual(
    await win.evaluate(`Array.from(document.querySelectorAll(".history-view .history-records li"), row => {
      const revert = row.querySelector(".history-revert");
      return [row.dataset.seq, revert ? [
        revert.querySelector("button")?.getAttribute("aria-disabled"),
        revert.querySelector("small")?.textContent,
      ] : null];
    }).filter(([, revert]) => revert)`),
    reverts.map((seq) => [seq, ["true", "Not available yet"]]),
    `${mode} History offers Revert disabled, with the reason, where it can be reverted`,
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
    ]).filter(([label]) => label !== "Created")`),
    stats,
    `${mode} History counts and Version`,
  );
  if (created !== undefined)
    assert.deepEqual(
      await win.evaluate(`(() => {
        const stat = Array.from(document.querySelectorAll(".history-stats > div")).at(-1);
        return [
          stat?.querySelector("dt")?.textContent,
          stat?.querySelector("dd")?.textContent === new Intl.DateTimeFormat(undefined, {dateStyle: "medium"}).format(new Date(${JSON.stringify(created)})),
        ];
      })()`),
      ["Created", true],
      `${mode} History ends its stats with the Task's Created date`,
    );
  // Wide draws the Task id with Copy in the header; Compact keeps it in the header's menu (fix round 1, R3).
  const copy = `Copy Task id ${task.id}`;
  await expectControlRadius(
    win,
    `${mode} History`,
    mode === "compact" ? [back, "Task actions"] : [back, copy],
    report,
  );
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
      detailWidth: document.querySelector(".shell-detail")?.getBoundingClientRect().width ?? 0,
      pageWidth: document.documentElement.clientWidth,
    };
  })()`),
  );
  assert.equal(metrics.layout, mode);
  if (mode === "compact")
    assert.equal(
      metrics.width,
      metrics.pageWidth,
      "Compact History replaces the planning pane and editor",
    );
  else
    assert.equal(
      Math.abs(metrics.width + metrics.detailWidth - metrics.pageWidth) <= 1,
      true,
      "Wide History fills the main pane beside the details",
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
