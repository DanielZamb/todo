import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import fixture from "./fixture.json" with { type: "json" };

export async function captureHistoryStates({
  candidate, compact, page, signal, open, find, click, fill, pause, evaluate, report, shot,
}) {
  async function requestServiceAction(id, action) {
    report({ kind: "service-action", id, action });
    const path = `service-action-${id}.json`;
    const deadline = Date.now() + 4000;
    while (!existsSync(path) && Date.now() < deadline) await pause(60);
    assert.equal(JSON.parse(readFileSync(path, "utf8")).action, action);
  }

  async function pageText(test, ms) {
    const deadline = Date.now() + ms;
    let text = await evaluate("document.body.innerText");
    while (!test.test(text) && Date.now() < deadline) {
      await pause(90);
      text = await evaluate("document.body.innerText");
    }
    return text;
  }

  await open(fixture.history.task);
  if (candidate && compact) await click("button", /^Title/);
  await fill("textbox", /^Title$/i, fixture.conflict.draft);
  await shot("editor", "dirty-before-history");
  if (candidate && compact) {
    const propertyExit = await find("button", "All fields");
    await page.click(propertyExit.node, signal);
    await find("heading", "What do you want to change?");
    const entry = await find("button", /^History\b/);
    report({ kind: "history-navigation-readback", from: propertyExit.name, role: entry.role, entry: entry.name });
  }

  await requestServiceAction(0, "pause");
  if (candidate && !compact) await click("tab", /^History\b/);
  else if (compact) await click("button", /^History\b/);
  else await click("button", "Open History");
  const loading = /Loading History/u;
  assert.match(await pageText(loading, 4000), loading);
  await shot("history", "loading");

  await requestServiceAction(1, "stop");
  const failure = /Could not load History|error [0-9]+|Offline \(read only\)|Could not reach|connection.*(?:failed|closed)|Todo is unavailable/i;
  const interrupted = await pageText(failure, 6500);
  const message = interrupted.split("\n").find((line) => failure.test(line));
  report({ kind: "history-transport-readback", loading: true, interrupted: message ?? null,
    stillLoading: loading.test(interrupted) });
  await shot("history", message ? "interrupted" : "stalled-after-disconnect");

  if (!candidate) await click("button", compact ? "Back to Task" : "Back to Tasks");
  else if (compact) {
    await click("button", fixture.conflict.draft);
    await click("button", /^Title/);
  }
  const field = await find("textbox", /^Title$/i);
  const draft = await page.readText(field.node, signal);
  assert.equal(draft, fixture.conflict.draft);
  const disabledSave = await evaluate(`[...document.querySelectorAll("button")].some(button =>
    button.textContent.trim() === "Save changes" && (button.disabled || button.getAttribute("aria-disabled") === "true"))`);
  const connection = await pageText(/offline|could not|failed|unavailable/i, 3000);
  report({ kind: "disconnected-draft-readback", draft, disabledSave,
    message: connection.split("\n").find((line) => /offline|could not|failed|unavailable/i.test(line)) ?? null });
  await shot("editor", disabledSave ? "disconnected-read-only" : "disconnected-draft");

  if (!candidate) {
    await click("button", "Back to tasks");
    await click("button", "Reconnect");
    const unavailable = /Todo is unavailable/u;
    assert.match(await pageText(unavailable, 6500), unavailable);
    await shot("list", "reconnect-error");
  }
}
