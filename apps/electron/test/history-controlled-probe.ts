import assert from "node:assert/strict";
import type { authWindow } from "./auth-window.ts";
import { leaveHistoryTab, openHistoryView } from "./history-open.ts";

export async function probeControlledHistory({
  win,
  peer,
  census,
  report,
}: {
  win: Awaited<ReturnType<typeof authWindow>>;
  peer: (path: string) => Promise<unknown>;
  census: (field: string, count: number) => Promise<void>;
  report: (fields: object) => void;
}) {
  const first = "Authorized Home on new port";
  const second = "Controlled other Task";
  const row = () =>
    win.evaluate(
      'document.querySelector(".history-view .history-records li")?.dataset.seq',
    );
  await win.click("button", `Open ${first}`);
  await peer("hold-history");
  await openHistoryView(win, "full");
  await census("heldHistory", 1);
  await win.find("StaticText", "Loading History…");
  assert.equal(await row(), undefined, "Loading History has no entries");
  await win.click("button", "Back to Tasks");
  // Back leaves the read to the History tab, which still watches the Task: leaving the tab cancels it.
  await leaveHistoryTab(win);
  await census("heldHistoryClosed", 1);
  await win.click("button", "Back to tasks");
  await win.click("button", `Open ${second}`);
  await openHistoryView(win, "full");
  await win.find("StaticText", "Could not load History.");
  assert.equal(await row(), undefined, "Failed History has no entries");
  await win.click("button", "Back to Tasks");
  await leaveHistoryTab(win);
  await win.evaluate(`(() => {
    const now = Date.now;
    const interval = window.setInterval;
    let current = Date.parse("2026-11-21T12:00:10Z");
    Date.now = () => current;
    window.setInterval = (callback, wait, ...args) => {
      if (wait === 60_000) window.advanceHistoryClock = () => {
        current += 60_000;
        callback(...args);
      };
      return interval(callback, wait, ...args);
    };
    window.restoreHistoryClock = () => {
      Date.now = now;
      window.setInterval = interval;
      delete window.advanceHistoryClock;
      delete window.restoreHistoryClock;
    };
  })()`);
  await openHistoryView(win, "full");
  await win.waitFor(
    async () => (await row()) === "24",
    "Second History displays its record at sequence 24",
  );
  await win.find("StaticText", "Just now");
  await win.waitFor(
    async () =>
      (await win.evaluate("typeof window.advanceHistoryClock")) === "function",
    "History schedules its presentation clock",
  );
  await win.evaluate("window.advanceHistoryClock()");
  await win.find("StaticText", "1 minute ago");
  await win.evaluate("window.restoreHistoryClock()");
  await peer("history-release");
  await census("lateHistoryAttempt", 1);
  assert.deepEqual(
    await win.evaluate(`[
      document.querySelector(".history-view h1")?.textContent,
      document.querySelector(".history-view .task-identity code")?.textContent,
      Array.from(document.querySelectorAll(".history-view .history-records li"), node => [
        node.dataset.seq, node.querySelector("strong")?.textContent, node.querySelector("p:not([class])")?.textContent,
      ]),
      Array.from(document.querySelectorAll(".history-stats > div"), stat => stat.querySelector("dt")?.textContent),
      Array.from(document.querySelectorAll(".history-stats dd"), node => node.textContent).slice(0, 3),
    ]`),
    [
      second,
      "other",
      [["24", "Edited", "Rejected attempt. This attempt could not be saved."]],
      ["Changes", "Rejected", "Version", "Created"],
      ["0", "1", "1"],
    ],
    "Late first History cannot replace second History",
  );
  await win.click("button", "Back to Tasks");
  await win.click("button", "Back to tasks");
  report({
    kind: "controlled-history-turnover",
    first: "aborted",
    second: { seq: 24, outcome: "rejected", label: "Edited" },
    failed: "Could not load History.",
  });
}
