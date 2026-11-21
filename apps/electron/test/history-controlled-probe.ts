import assert from "node:assert/strict";
import type { authWindow } from "./auth-window.ts";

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
      'document.querySelector(".history-records li span")?.textContent',
    );
  await win.click("button", `Open ${first}`);
  await peer("hold-history");
  await win.click("button", "Open History");
  await census("heldHistory", 1);
  await win.find("StaticText", "Loading History…");
  assert.equal(await row(), undefined, "Loading History has no entries");
  await win.click("button", "Back to Tasks");
  await census("heldHistoryClosed", 1);
  await win.click("button", "Back to tasks");
  await win.click("button", `Open ${second}`);
  await win.click("button", "Open History");
  await win.find("StaticText", "Could not load History.");
  assert.equal(await row(), undefined, "Failed History has no entries");
  await win.click("button", "Back to Tasks");
  await win.click("button", "Open History");
  await win.waitFor(
    async () => (await row()) === "24 · rejected",
    "Second History displays 24 · rejected",
  );
  await peer("history-release");
  await census("lateHistoryAttempt", 1);
  assert.deepEqual(
    await win.evaluate(`[
      document.querySelector(".history-view h1")?.textContent,
      document.querySelector(".history-view .task-identity code")?.textContent,
      Array.from(document.querySelectorAll(".history-records li span"), node => node.textContent),
      Array.from(document.querySelectorAll(".history-stats dd"), node => node.textContent),
    ]`),
    [second, "other", ["24 · rejected"], ["0", "1", "1"]],
    "Late first History cannot replace second History",
  );
  await win.click("button", "Back to Tasks");
  await win.click("button", "Back to tasks");
  report({
    kind: "controlled-history-turnover",
    first: "aborted",
    second: "24 · rejected",
    failed: "Could not load History.",
  });
}
