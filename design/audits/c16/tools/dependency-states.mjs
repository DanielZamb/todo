import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import fixture from "./fixture.json" with { type: "json" };

// The Dependency dialog's states, on both products (P1 8ee817a3, UI reviewer E1): a typed search with a match and with none, Blocks
// with the two linked Tasks, and one write held open ("Updating") and then refused (the loop). The fixture's "Prepare launch notes"
// blocks the launch post, so checking the launch post as something it depends on is a loop: the server refuses it and nothing changes
// (the refusal is recorded as a rejected attempt in the Store's History, a Store that belongs to this one run). The write is held by
// the supervisor, which stops the scratch server for the length of one frame (service-control.ts, dependencyServiceControl).
export async function captureDependencyStates({
  candidate, compact, open, find, click, fill, pause, evaluate, report, shot,
}) {
  const search = "Search Tasks in this Profile";
  const dialog = /depends on…$/u;

  async function requestServiceAction(id, action) {
    report({ kind: "service-action", id, action });
    const path = `service-action-${id}.json`;
    const deadline = Date.now() + 4000;
    while (!existsSync(path) && Date.now() < deadline) await pause(60);
    assert.equal(JSON.parse(readFileSync(path, "utf8")).action, action);
  }

  // Candidate 16's direction item is a button, the rewrite's a radio.
  async function direction(name) {
    const roles = candidate ? ["button", "radio"] : ["radio", "button"];
    assert.ok((await click(roles[0], name, false)) || (await click(roles[1], name)), `Missing direction ${name}`);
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
  await click(compact ? "button" : "tab", /^Dependencies\b/);
  await click("button", "Add dependency");
  await find("dialog", dialog);
  await pause(700);

  await fill("textbox", search, "launch post");
  await pause(700);
  await shot("dependencies", "dialog-search");

  await fill("textbox", search, "zzzz-no-audit-task");
  await pause(700);
  await shot("dependencies", "dialog-empty");

  await fill("textbox", search, "");
  await pause(700);
  await direction("Blocks");
  await pause(700);
  await shot("dependencies", "dialog-blocks");

  await direction("Depends on");
  await pause(500);
  await fill("textbox", search, "launch post");
  await pause(700);

  // One write, held open: the press, the pending state, the frame, the release. The checks are read before the release and judged after it.
  await requestServiceAction(0, "pause");
  await click("checkbox", /^Publish\s+the\s+launch\s+post\b/u);
  await pause(450);
  const writing = await evaluate(`(() => {
    const text = document.body.innerText;
    return {
      updating: /Updating/u.test(text) || document.querySelector('[aria-label="Updating"]') !== null,
      busyRows: document.querySelectorAll('[aria-busy="true"]').length,
      offline: /offline|read[- ]only|could not reach|todo is unavailable/iu.test(text),
    };
  })()`);
  await shot("dependencies", "dialog-writing");
  await requestServiceAction(1, "resume");
  report({ kind: "dependency-writing-check", ...writing });
  // The run fails only if the pending state is missing. `offline` is printed for the window's output and judged on the frame: a word
  // such as "read-only" may sit in the page's own static text, and a false failure here would cost the whole window.
  assert.ok(writing.updating, "The held write shows the pending state");

  const loop = /loop/iu;
  assert.match(await pageText(loop, 6000), loop, "The loop is refused in words");
  await pause(500);
  await shot("dependencies", "dialog-loop");

  await click("button", "Close");
  assert.ok(!(await find("dialog", dialog, false)), "The Dependency dialog closes");
}
