import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { authWindow, object } from "./auth-window.ts";
import { expectControlRadius } from "./control-token-probe.ts";

export const taskStockCaptures = [
  "m46-wide-edit",
  "m46-conflict",
  "m46-compact-edit",
] as const;
export const taskStockTokenCaptures = [
  "m46-wide-edit-tokens",
  "m46-conflict-tokens",
  "m46-compact-edit-tokens",
] as const;

type Probe = Parameters<typeof authWindow>;

export async function probeTaskStock({
  send,
  entry,
  signal,
  home,
  report,
  checkTokens,
}: {
  send: Probe[0];
  entry: Probe[1];
  signal: Probe[2];
  home: string;
  report: (fields: object) => void;
  checkTokens: boolean;
}) {
  const win = await authWindow(send, entry, signal);
  const captures = checkTokens ? taskStockTokenCaptures : taskStockCaptures;
  async function tokens(
    stage: string,
    names: readonly string[],
    checked?: string,
  ) {
    if (checkTokens)
      await expectControlRadius(win, stage, names, report, checked);
  }
  const input = object(
    JSON.parse(await readFile(join(home, "auth-input.json"), "utf8")),
  );
  const port = Number(process.env.TODO_ELECTRON_SCRATCH_PORT);
  assert.ok(
    Number.isInteger(port) && port > 0 && port !== 4310 && port !== 14310,
  );
  assert.equal(typeof input.passphrase, "string");
  const origin = `http://127.0.0.1:${port}`;
  let credential: string | undefined;
  async function request(
    path: string,
    status: number,
    method = "GET",
    body?: object,
  ) {
    const response = await fetch(origin + path, {
      method,
      signal,
      redirect: "error",
      headers: {
        ...(body && { "content-type": "application/json" }),
        ...(credential && { authorization: `Bearer ${credential}` }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    return status === 204 ? undefined : response.json();
  }
  const issued = object(
    await request("/auth/sessions", 200, "POST", {
      passphrase: input.passphrase,
    }),
  );
  assert.equal(typeof issued.credential, "string");
  credential = issued.credential;

  await win.evaluate(`(() => {
    window.taskObservations = [];
    window.addEventListener("todo:diagnostic", event => window.taskObservations.push(event.detail));
  })()`);
  if (checkTokens) {
    await win.click("switch", "Reveal Passphrase");
    await tokens(
      "Session",
      ["Sign in", "Reveal Passphrase"],
      "Reveal Passphrase",
    );
    await win.click("switch", "Reveal Passphrase");
  }
  await win.fill("Passphrase", input.passphrase);
  await win.key("Enter");
  await win.find("button", "Team 2");
  await tokens("Profile chooser", ["Team 2", "Team 10", "Sign out"]);
  await win.click("button", "Team 2");

  const profiles = await request("/profiles", 200);
  assert.ok(Array.isArray(profiles));
  const team = profiles.map(object).find(({ name }) => name === "Team 2");
  assert.ok(team && typeof team.id === "string");
  const path = `/profiles/${team.id}/tasks`;
  const tasks = await request(path, 200);
  assert.ok(Array.isArray(tasks));
  const original = object(tasks[0]);
  assert.equal(original.title, "Review Team 2 release");
  assert.equal(original.version, 1);
  assert.equal(typeof original.id, "string");
  const item = `${path}/${original.id}`;
  const copy = `Copy Task id ${original.id}`;
  const open = (title: string) => win.click("button", `Open ${title}`);
  const field = (text: string) =>
    win.waitFor(
      async () =>
        (await win.evaluate(
          `document.querySelector('[name=title]')?.value === ${JSON.stringify(text)}`,
        )) === true,
      `Expected Title ${text}`,
    );
  async function version(text: string) {
    await win.find("region", "Edit task");
    await win.waitFor(
      async () =>
        (await win.evaluate(
          `document.querySelector('section[aria-labelledby="task-editor-title"] .task-version')?.textContent === ${JSON.stringify(text)}`,
        )) === true,
      `Expected editor ${text}`,
    );
  }
  const editorFocused = () =>
    win.evaluate("document.activeElement?.classList.contains('task-editor')");
  const focus = () =>
    win.evaluate(
      "document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.getAttribute('name')",
    );
  const present = async (name: string) =>
    (await win.elements()).some((node) => node.name === name);
  async function missing(name: string) {
    await win.waitFor(
      async () => !(await present(name)),
      `Expected no accessible ${name}`,
    );
  }

  await win.click("button", copy);
  await win.find("StaticText", "Task id copied");
  await tokens("Task list", ["Open Review Team 2 release", copy, "Quick add"]);
  await open("Review Team 2 release");
  assert.equal(
    await editorFocused(),
    true,
    "Opening the editor focuses its region",
  );
  await win.find("textbox", "Description");
  await tokens("Wide editor", ["Task actions", copy, "Save changes"]);
  await win.capture(home, captures[0]);
  await win.fill("Title", "Edited by desktop");
  await win.click("button", "Save changes");
  await version("open · Version 2");
  await win.find("button", "Open Edited by desktop");
  assert.equal(object(await request(item, 200)).title, "Edited by desktop");

  await win.fill("Title", "Preserved desktop draft");
  await request(item, 200, "PATCH", {
    from_version: 2,
    changes: {
      title: "Changed by second Session",
      description: "Competing description",
    },
  });
  await win.find("button", "Open Changed by second Session");
  await field("Preserved desktop draft");
  await win.click("button", "Save changes");
  // The refused save keeps the draft and says so; the Conflict resolution view (round P1 6886134b) takes it from there:
  // the title overlaps (mine against the other Session's), the description is the other Session's alone.
  await win.find("button", "Review conflict");
  await field("Preserved desktop draft");
  await tokens("Conflict", ["Review conflict"]);
  await win.capture(home, captures[1]);
  await win.click("button", "Review conflict");
  await win.find("button", "Keep all mine");
  await win.click("button", "Keep all mine");
  await win.click("button", "Save resolution");
  await version("open · Version 4");
  const saved = object(await request(item, 200));
  assert.deepEqual(
    [saved.title, saved.description, saved.version],
    ["Preserved desktop draft", "Competing description", 4],
  );
  await win.fill("Title", "Discard me");
  await win.click("button", "Task actions");
  await win.click("menuitem", "Discard changes");
  assert.equal(await focus(), "Open Preserved desktop draft");
  await missing("Discard me");

  await win.click("button", "Compact mode");
  await win.click("button", "Navigate tasks");
  await win.find("menuitemradio", "Team 2");
  await win.key("Escape");
  assert.equal(await focus(), "Navigate tasks");
  await open("Preserved desktop draft");
  assert.equal(
    await editorFocused(),
    true,
    "Opening the editor focuses its region",
  );
  await win.find("button", "Description");
  await win.find("button", copy);
  await tokens("Compact editor", ["Task actions", copy, "Save changes"]);
  await win.capture(home, captures[2]);
  await win.key("Escape");
  assert.equal(await focus(), "Open Preserved desktop draft");
  await win.key("Enter");
  // Compact opens on the question, with every field hidden: the editor is the thing to find.
  await win.find("region", "Edit task");
  await win.click("button", "Task actions");
  await win.click("menuitem", "Complete task");
  await version("done · Version 5");
  await win.click("button", "Task actions");
  await win.click("menuitem", "Reopen task");
  await version("open · Version 6");
  await win.click("button", "Task actions");
  await win.click("menuitem", "Cancel task");
  await version("cancelled · Version 7");
  await request(`${item}?from_version=7`, 200, "DELETE");
  await win.find("StaticText", "The selected Task is no longer available.");
  await missing("Open Preserved desktop draft");
  await missing(copy);

  await win.click("button", "Quick add");
  await win.find("dialog", "Add task");
  await tokens("Compact create", ["Add task", "Cancel"]);
  await win.fill("Title", "Created in Compact");
  await win.key("Enter");
  await win.find("StaticText", "Task added");
  await win.find("button", "Open Created in Compact");
  await win.click("button", "Navigate tasks");
  await win.click("menuitemradio", "Team 10");
  await win.find("button", "Open Plan Team 10 launch");
  await missing("Open Created in Compact");
  await win.click("button", "Navigate tasks");
  await win.click("menuitem", "Sign out");
  await win.find("textbox", "Passphrase");
  await request("/auth/session", 204, "DELETE");

  const observations = await win.evaluate("window.taskObservations");
  assert.ok(Array.isArray(observations));
  const events = observations.map(object);
  for (const [id, subtype, mode] of [
    ["I07", "task.selection.pointer", "full"],
    ["I07", "task.selection.keyboard", "compact"],
    // Escape in Compact closes the editor and parks its draft (a Back); only Discard changes is a cancelDraft, and it is Wide's here.
    ["I07", "compactBack", "compact"],
    ["I12", "save", "full"],
    ["I12", "complete", "compact"],
    ["I11", "sheetAdd", "compact"],
  ]) {
    const start = events.find(
      (event) =>
        event.name === "ui.input.observed" &&
        object(event.category).inventory_id === id &&
        object(event.category).subtype === subtype &&
        event.mode === mode,
    );
    assert.ok(start, `Expected observed input ${id} ${subtype} ${mode}`);
    assert.ok(
      start.input_kind === "pointer" || start.input_kind === "keyboard",
    );
    const commits = events.filter(
      (event) =>
        event.name === "ui.result.committed" &&
        event.trace_id === start.trace_id,
    );
    assert.deepEqual(
      commits.map((event) => event.render_stage),
      ["layout_complete"],
    );
  }
  report({
    kind: "task-stock-witness",
    copy,
    savedVersion: saved.version,
    cancelledVersion: 7,
    remoteDelete: true,
    trustedInteractions: events,
  });
}
