import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChromiumCommands } from "../../../harness/src/electron/chromium.ts";
import { authWindow, object } from "./auth-window.ts";

export const authStockCaptures = [
  "m45-signed-out",
  "m45-profiles",
  "m45-compact-profiles",
  "m45-scoped",
] as const;

export async function probeStockAuth({
  send,
  entry,
  signal,
  home,
  report,
}: {
  send: ChromiumCommands;
  entry: URL;
  signal: AbortSignal;
  home: string;
  report: (fields: object) => void;
}) {
  const win = await authWindow(send, entry, signal);
  const input = object(
    JSON.parse(await readFile(join(home, "auth-input.json"), "utf8")),
  );
  if (typeof input.passphrase !== "string" || typeof input.token !== "string")
    throw new Error("Missing private scratch credential inputs.");
  await win.find("heading", "Sign in to Todo");
  await win.waitFor(
    async () =>
      (await win.evaluate('document.activeElement?.type === "password"')) ===
      true,
    "Passphrase receives keyboard focus",
  );
  await win.capture(home, "m45-signed-out");
  await win.evaluate(`(() => {
    window.authObservations = [];
    window.addEventListener("todo:diagnostic", event => window.authObservations.push(event.detail));
  })()`);

  await win.fill("Passphrase", "deliberately-invalid-test-passphrase");
  await win.key("Enter");
  await win.find("StaticText", "The credential was rejected.");
  assert.equal(
    await win.evaluate('document.activeElement?.value === ""'),
    true,
    "Rejected input cleared",
  );
  assert.equal(
    await win.evaluate(
      "window.todo.credential.read().then(value => value === null)",
    ),
    true,
  );
  report({
    kind: "credential-refusal",
    input: "Enter",
    rendered: "The credential was rejected.",
    stored: false,
  });

  await win.fill("Passphrase", input.passphrase);
  assert.equal(
    await win.evaluate('document.querySelector("input")?.type'),
    "password",
  );
  await win.key("Tab");
  assert.equal(
    await win.evaluate('document.activeElement?.getAttribute("aria-label")'),
    "Reveal Passphrase",
  );
  await win.key("Space");
  assert.equal(
    await win.evaluate('document.querySelector("input")?.type'),
    "text",
  );
  await win.key("Space");
  assert.equal(
    await win.evaluate('document.querySelector("input")?.type'),
    "password",
  );
  await win.click("button", "Sign in");
  await win.find("heading", "Choose a Profile");
  const choices = (await win.elements())
    .filter((node) => node.role === "button")
    .map(({ name }) => name);
  assert.deepEqual(choices, ["Team 2", "Team 10", "Sign out"]);
  assert.equal(
    await win.evaluate(
      "window.todo.credential.read().then(value => value?.startsWith('ses_'))",
    ),
    true,
  );
  await win.capture(home, "m45-profiles");
  report({
    kind: "authorized-profile-list",
    choices: choices.slice(0, 2),
    focus: "Choose a Profile",
  });

  await win.click("button", "Team 2");
  await win.find("heading", "Review Team 2 release");
  await win.find("button", "Profile: Team 2");
  assert.equal(
    await win.evaluate("document.activeElement?.textContent"),
    "All tasks",
  );
  assert.ok(
    !(await win.elements()).some(({ name }) => name === "Plan Team 10 launch"),
    "Other Task absent",
  );
  report({
    kind: "bootstrap",
    profile: "Team 2",
    task: "Review Team 2 release",
    layout: "full",
  });

  await win.click("button", "Compact mode");
  await win.click("button", "Navigate tasks");
  await win.find("menuitemradio", "Team 10");
  await win.capture(home, "m45-compact-profiles");
  report({
    kind: "compact-menu",
    width: await win.evaluate("innerWidth"),
    focusInside: await win.evaluate(
      'document.activeElement?.closest("[role=menu]") !== null',
    ),
  });
  await win.key("Escape");
  assert.equal(
    await win.evaluate('document.activeElement?.getAttribute("aria-label")'),
    "Navigate tasks",
  );
  await win.key("Enter");
  await win.click("menuitemradio", "Team 10");
  await win.find("heading", "Plan Team 10 launch");
  assert.ok(
    !(await win.elements()).some(
      ({ name }) => name === "Review Team 2 release",
    ),
    "Previous Task absent",
  );
  report({
    kind: "bootstrap",
    profile: "Team 10",
    task: "Plan Team 10 launch",
    layout: "compact",
  });

  await win.click("button", "Navigate tasks");
  await win.click("menuitem", "Sign out");
  await win.find("textbox", "Passphrase");
  assert.equal(
    await win.evaluate(
      "window.todo.credential.read().then(value => value === null)",
    ),
    true,
  );
  assert.ok(
    !(await win.elements()).some(
      ({ name }) => name === "Plan Team 10 launch" || name === "Team 10",
    ),
    "Signed out conceals Profile and Task",
  );
  await win.click("button", "Use an Access Token");
  await win.fill("Access Token", input.token);
  await win.key("Enter");
  await win.find("heading", "Plan Team 10 launch");
  await win.click("button", "Navigate tasks");
  await win.find("menuitemradio", "Team 10");
  assert.ok(
    !(await win.elements()).some(
      ({ name }) => name === "Team 2" || name === "Review Team 2 release",
    ),
    "Scoped credential only sees Team 10",
  );
  await win.capture(home, "m45-scoped");
  report({ kind: "scoped-profile-list", profiles: ["Team 10"] });
  await win.click("menuitem", "Sign out");
  await win.find("textbox", "Passphrase");
  assert.equal(
    await win.evaluate(
      "window.todo.credential.read().then(value => value === null)",
    ),
    true,
  );

  const observed = await win.evaluate("window.authObservations");
  assert.ok(Array.isArray(observed));
  const events = observed.map(object);
  const categories = new Set(["I01", "I02", "I03"]);
  const inputEvents = events.filter(
    (event) =>
      event.name === "ui.input.observed" &&
      categories.has(object(event.category).inventory_id),
  );
  assert.deepEqual(
    inputEvents.map((event) => object(event.category).inventory_id),
    ["I01", "I01", "I03", "I03", "I02", "I01", "I02"],
  );
  for (const start of inputEvents) {
    assert.ok(
      start.input_kind === "keyboard" || start.input_kind === "pointer",
    );
    const committed = events.filter(
      (event) =>
        event.name === "ui.result.committed" &&
        event.trace_id === start.trace_id,
    );
    assert.equal(committed.length, 1);
    assert.equal(committed[0]?.render_stage, "layout_complete");
    assert.equal(
      events.filter(
        (event) =>
          event.name === "ui.action.ended" && event.trace_id === start.trace_id,
      ).length,
      1,
    );
  }
  report({ kind: "auth-observations", events });
}
