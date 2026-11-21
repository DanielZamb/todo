import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { authWindow, object } from "./auth-window.ts";

export const searchCaptures = [
  "m52-inline-search",
  "m52-chip-selected",
  "m52-description-match",
] as const;

type Probe = Parameters<typeof authWindow>;

export async function probeSearch({
  send,
  entry,
  signal,
  home,
  stock,
  report,
}: {
  send: Probe[0];
  entry: Probe[1];
  signal: Probe[2];
  home: string;
  stock: boolean;
  report: (fields: object) => void;
}) {
  const win = await authWindow(send, entry, signal);
  const { passphrase, first, review, later, otherTask, anchor, profile } =
    object(JSON.parse(await readFile(join(home, "auth-input.json"), "utf8")));
  assert.equal(typeof passphrase, "string");
  if (typeof passphrase !== "string" || typeof profile !== "string")
    throw new Error("Expected a scratch Session and Profile.");
  const rows = async (ids: unknown[]) => {
    const expected = JSON.stringify(ids);
    await win.waitFor(
      async () =>
        (await win.evaluate(`document.querySelector('.task-search-result')?.getAttribute('aria-busy') === 'false' &&
        JSON.stringify(Array.from(document.querySelectorAll('.task-search-result li'), row =>
        row.dataset.taskId || row.querySelector('button[aria-label^="Copy Task id "]')?.getAttribute('aria-label')?.slice(13)))`)) ===
        expected,
      `Expected ordered Task ids ${expected}`,
    );
  };
  const search = (text: string) => win.fill("Search tasks", text);
  async function selectView(name: "All tasks" | "Today") {
    if (!stock) return win.click("button", name);
    const control = (await win.elements()).find(
      (element) =>
        element.role === "button" &&
        element.name.startsWith(name) &&
        /^\d+$/u.test(element.name.slice(name.length).trim()),
    );
    assert.ok(
      control,
      `Expected the named ${name} navigation control with its count.`,
    );
    await win.click("button", control.name);
  }
  const markerText = async () =>
    win.evaluate(
      `Array.from(document.querySelectorAll('.task-search-result mark'), mark => mark.textContent)`,
    );
  await win.evaluate(`(() => {
    window.searchEvents = [];
    window.addEventListener('todo:diagnostic', event => window.searchEvents.push(event.detail));
  })()`);
  await win.fill("Passphrase", passphrase);
  await win.key("Enter");
  await win.click("button", "Search work");

  await search("STRASSE");
  await rows([first, later]);
  assert.deepEqual(await markerText(), ["Straße", "Straße"]);
  assert.equal(
    await win.evaluate(
      `getComputedStyle(document.querySelector('[aria-label="Search tasks"]')).borderTopLeftRadius`,
    ),
    "7.2px",
  );
  if (stock) await win.capture(home, searchCaptures[0]);

  await search("strasse P1");
  await rows([first, later]);
  await win.key("Enter");
  await rows([first]);
  await win.find("button", "Edit filter P1");
  const chipBackground = await win.evaluate(
    `getComputedStyle(document.querySelector(".task-search-chip")).backgroundColor`,
  );
  await win.evaluate(`(() => {
    const editor = document.querySelector('[aria-label="Search tasks"]');
    editor.focus();
    window.getSelection().selectAllChildren(editor);
  })()`);
  await win.waitFor(
    async () =>
      (await win.evaluate(`(() => {
      const selected = document.querySelector(".task-search-chip[data-selected]");
      return selected !== null && getComputedStyle(selected).backgroundColor !== ${JSON.stringify(chipBackground)};
    })()`)) === true,
    "The selected Chip uses its authored state.",
  );
  await win.evaluate("window.getSelection().collapseToEnd()");
  await win.click("button", "Edit filter P1");
  await win.fill("Replace filter P1", "p4");
  await win.key("Enter");
  await rows([later]);
  await win.click("button", "Edit filter p4");
  await win.fill("Replace filter p4", "p2 p3");
  await win.key("Enter");
  await win.waitFor(
    async () =>
      (await win.evaluate(
        `document.querySelector(".task-search-edit [role=alert]")?.textContent`,
      )) === "Enter one complete filter word.",
    "Invalid replacement leaves the applied chip intact.",
  );
  await rows([later]);
  await win.key("Escape");
  await win.click("button", "Remove filter p4");
  await rows([first, later]);

  await search("@");
  await win.find("option", "Plan space");
  assert.ok(
    !(await win.elements()).some(({ name }) => name === "Private plan"),
  );
  await win.click("option", "Plan space");
  await rows([first]);
  await win.find("button", "Edit filter @Plan space");
  if (stock) await win.capture(home, searchCaptures[1]);
  await win.click("button", "Clear filters");

  await search('"cafe"');
  await rows([review]);
  assert.deepEqual(await markerText(), ["Cafe\u0301"]);
  if (stock) await win.capture(home, searchCaptures[2]);
  await selectView("Today");
  await win.waitFor(
    async () =>
      (await win.evaluate(
        `document.querySelector('.task-search-result section[aria-label="Overdue"]') !== null`,
      )) === true,
    "Today publishes the Overdue group.",
  );
  await rows([review]);
  const events =
    await win.evaluate(`(window.searchProof?.events ?? window.searchEvents)
    .filter(event => event.name === 'ui.result.committed')
    .map(event => [event.category.inventory_id, event.category.subtype, event.render_stage, event.outcome])`);
  assert.ok(Array.isArray(events));
  for (const [inventory, subtype] of [
    ["I04", "viewSwitch"],
    ["I05", "applyFilters"],
    ["I06", "search"],
  ]) {
    assert.ok(
      events.some(
        (event) =>
          JSON.stringify(event) ===
          JSON.stringify([inventory, subtype, "layout_complete", "completed"]),
      ),
      `Missing ${inventory} ${subtype} layout completion`,
    );
  }

  await search("meter");
  await rows([anchor]);
  const port = Number(process.env.TODO_ELECTRON_SCRATCH_PORT);
  assert.ok(
    Number.isInteger(port) && port > 0 && port !== 4310 && port !== 14310,
  );
  const origin = `http://127.0.0.1:${port}`;
  async function post(path: string, body: object, credential?: string) {
    return fetch(origin + path, {
      method: "POST",
      signal,
      redirect: "error",
      headers: {
        "content-type": "application/json",
        ...(credential && { authorization: `Bearer ${credential}` }),
      },
      body: JSON.stringify(body),
    });
  }
  const issue = await post("/auth/sessions", { passphrase });
  assert.equal(issue.status, 200);
  const { credential } = object(await issue.json());
  assert.equal(typeof credential, "string");
  if (typeof credential !== "string")
    throw new Error("Missing scratch Session.");
  for (let index = 0; index < 5; index++) {
    const created = await post(
      `/profiles/${encodeURIComponent(profile)}/tasks`,
      {
        title: "Meter future",
        description: "ﷺ".repeat(60_000),
        due_at: { kind: "date", date: "2099-01-01" },
      },
      credential,
    );
    assert.equal(created.status, 200);
    await created.body?.cancel();
  }
  await selectView("All tasks");
  await win.waitFor(
    async () =>
      (await win.evaluate(
        `document.querySelector('.task-search-error [role="alert"]')?.textContent?.startsWith('Search is too broad.')`,
      )) === true,
    "The All tasks query must report Too broad.",
  );
  if (stock) {
    await win.click("button", "Profile: Search work");
    await win.click("menuitemradio", "Search other");
  } else await win.click("button", "Search other");
  await rows([otherTask]);
  assert.equal(
    await win.evaluate(
      `document.querySelector('[aria-label="Search tasks"]')?.hasAttribute('data-empty')`,
    ),
    true,
  );
  assert.ok(!(await win.elements()).some(({ name }) => name === "Plan space"));
  await search("@");
  await win.find("option", "Private plan");
  assert.ok(!(await win.elements()).some(({ name }) => name === "Plan space"));
  report({ kind: "search-probe", stock, events });
}
