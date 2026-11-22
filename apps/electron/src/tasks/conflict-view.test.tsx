import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { valuesOf } from "./conflict-merge.ts";
import { ConflictResolution } from "./conflict-resolution.tsx";
import { ConflictView } from "./conflict-view.tsx";
import { choicesAt, conflictRows, resultRows } from "./conflict-view-model.ts";
import { fixtureTask } from "./task-fixture.ts";

// The scene: a person started on Version 3 and retitled it; another writer's change was accepted as
// Version 8, which retitled it differently and raised the priority.
const started = fixtureTask({ version: 3 as never });
const latestTask = fixtureTask({
  version: 8 as never,
  title: "Review the release metrics",
  priority: "P3",
});
const mine = { ...started, title: "Reviewed metrics" };
const context = {
  projects: [],
  tags: [],
  time: () => "a time",
  rule: (value: { rrule: string }) => `rule ${value.rrule}`,
};
const sides = {
  draft: valuesOf(mine),
  base: valuesOf(started),
  latest: valuesOf(latestTask),
  context,
};
const noop = () => {};
const props = {
  mode: "edit" as const,
  host: "pane" as const,
  compact: false,
  baseVersion: 3,
  latestVersion: 8,
  pending: false,
  readOnly: false,
  headingRef: null,
  onBack: noop,
  onSave: noop,
};
const view = (over: Partial<Parameters<typeof ConflictView>[0]> = {}) =>
  renderToStaticMarkup(
    <ConflictView
      {...props}
      rows={conflictRows(sides)}
      result={resultRows(sides, {})}
      choices={{}}
      onChoose={noop}
      {...over}
    />,
  );
const resolution = (
  over: Partial<Parameters<typeof ConflictResolution>[0]> = {},
) =>
  renderToStaticMarkup(
    <ConflictResolution
      {...props}
      draft={sides.draft}
      base={sides.base}
      latest={sides.latest}
      context={context}
      {...over}
    />,
  );
const text = (html: string) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<input[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const button = (html: string, name: string) =>
  [...html.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)]
    .map(([markup]) => markup)
    .find((markup) => text(markup) === name);

it("is a labelled region of the window, not a dialog, with its heading the first thing focus can take", () => {
  const html = view();
  const landmark = html.match(
    /^<main class="conflict-view" data-layout="wide" data-host="pane" aria-labelledby="([^"]+)">/,
  );
  expect(landmark).not.toBeNull();
  expect(html).toContain(
    `<h1 id="${landmark?.[1]}" tabindex="-1">Resolve task conflict</h1>`,
  );
  expect(html).not.toContain('role="dialog"');
  expect(html).not.toContain("aria-modal");
});

it("inside the Series dialog it is a section of the dialog, not a second main landmark", () => {
  const html = view({ host: "dialog", backLabel: "Back to the Series" });
  expect(html).toMatch(
    /^<div class="conflict-view" data-layout="wide" data-host="dialog" aria-labelledby=/,
  );
  expect(html).not.toContain("<main");
  expect(button(html, "Back to the Series")).toBeDefined();
});

it("draws the fork from the Version the person started on, then the three steps", () => {
  const html = view();
  expect(text(html)).toContain(
    "Another client changed this task while you were editing.",
  );
  expect(text(html)).toContain(
    "Version 3 You started here Version 8 Saved elsewhere Your edits Not saved yet",
  );
  expect(text(html)).toContain("1 What changed");
  expect(text(html)).toContain("2 Choose the title to keep 0 of 1 chosen");
  expect(text(html)).toContain("3 The result Version 8 Version 9");
});

it("lists what changed with the badge that says whether it merges", () => {
  const html = view();
  const chips = [
    ...html.matchAll(
      /<li data-status="([a-z]+)"><span class="change-field">([^<]+)<\/span><span class="change-badge">([^<]+)</g,
    ),
  ].map(([, status, field, badge]) => [status, field, badge]);
  expect(chips).toEqual([
    ["conflict", "Title", "Both changed"],
    ["theirs", "Priority", "Only them · merges"],
  ]);
});

it("offers two cards for each overlap, marks the words that differ, and shows what it was", () => {
  const html = view();
  expect(html).toContain(
    '<p class="resolution-before">Was <span>Prepare launch notes</span></p>',
  );
  expect(html).toMatch(
    /aria-label="Your change"[^>]*>[\s\S]*?<mark>Reviewed<\/mark> metrics<\/span>/,
  );
  expect(html).toMatch(
    /aria-label="Latest accepted"[^>]*>[\s\S]*?<mark>Review the release<\/mark> metrics<\/span>/,
  );
  // Neither card is chosen, and the priority that only they changed has no card: it merges.
  expect(html.match(/aria-checked="false"/g)).toHaveLength(2);
  expect(html.match(/data-field="/g)).toHaveLength(1);
  expect(button(html, "Keep all mine")).toBeDefined();
  expect(button(html, "Keep all theirs")).toBeDefined();
});

it("holds Save resolution until every overlap has a choice, and says how many are left", () => {
  const waiting = view();
  expect(button(waiting, "Save resolution")).toContain('disabled=""');
  expect(text(waiting)).toContain("1 choice left");
  expect(text(waiting)).toContain("Title Waiting for your choice Choose");
  expect(waiting).toContain('data-ready="false"');

  const chosen = view({
    choices: { title: "mine" },
    result: resultRows(sides, { title: "mine" }),
  });
  expect(button(chosen, "Save resolution")).not.toContain("disabled");
  expect(text(chosen)).toContain("Ready to save");
  expect(text(chosen)).toContain("1 of 1 chosen");
  expect(chosen).toContain('data-ready="true"');
  expect(chosen).toMatch(/data-choice="mine"[^>]*aria-checked="true"/);
  expect(chosen).toMatch(/data-choice="latest"[^>]*aria-checked="false"/);
});

it("builds the result from the choices: mine keeps the draft's title, latest takes theirs, and what only they changed merges", () => {
  expect(
    resultRows(sides, { title: "mine" }).map(({ key, text, source }) => [
      key,
      text,
      source,
    ]),
  ).toEqual([
    ["title", "Reviewed metrics", "yours"],
    ["priority", "P3", "theirs"],
  ]);
  expect(
    resultRows(sides, { title: "latest" }).map(({ text }) => text),
  ).toEqual(["Review the release metrics", "P3"]);
  expect(resultRows(sides, {}).map(({ text }) => text)).toEqual([null, "P3"]);
});

it("has no overlap to choose when the changes merge, and says so", () => {
  const only = { ...sides, draft: valuesOf(started) };
  const html = view({
    rows: conflictRows(only),
    result: resultRows(only, {}),
  });
  expect(html).not.toContain("Keep all mine");
  expect(text(html)).toContain("1 What changed");
  expect(text(html)).toContain("2 The result");
  expect(button(html, "Save resolution")).not.toContain("disabled");
  expect(text(html)).toContain("Ready to save");
  const nothing = view({ rows: [], result: [] });
  expect(text(nothing)).toContain(
    "No overlapping changes. Your changes can merge.",
  );
});

it("retries a refused action at the latest Version: no draft, no choices, one button", () => {
  const html = resolution({ mode: "retry" });
  expect(text(html)).toContain(
    "The server rejected this action with conflict. Review the latest accepted Version and retry.",
  );
  expect(text(html)).not.toContain("What changed");
  expect(text(html)).not.toContain("Your edits");
  expect(html).not.toContain("resolution-field");
  expect(button(html, "Save resolution")).toBeUndefined();
  expect(button(html, "Retry action")).not.toContain("disabled");
  expect(text(html)).toContain("1 The result Version 8 Version 9");
  expect(text(html)).toContain("Ready to save");
});

it("is read only offline and says it is saving while a write is pending", () => {
  const offline = view({ readOnly: true, choices: { title: "mine" } });
  expect(text(offline)).toContain("Offline (read only)");
  expect(button(offline, "Save resolution")).toContain('disabled=""');
  expect(button(offline, "Keep all mine")).toContain('disabled=""');
  expect(offline).toMatch(/role="radiogroup"[^>]*data-disabled/);

  const saving = view({ pending: true, choices: { title: "mine" } });
  expect(text(saving)).toContain("Saving…");
  expect(button(saving, "Save resolution")).toContain('disabled=""');
  expect(button(saving, "Not now")).toContain('disabled=""');
  const idle = view({ choices: { title: "mine" } });
  expect(button(idle, "Not now")).not.toContain("disabled");
});

it("says a write that did not settle in the footer, in place of the state, and only what the host gave", () => {
  const html = view({ error: "Offline. Check the connection and try again." });
  expect(html).toContain(
    '<p role="alert">Offline. Check the connection and try again.</p>',
  );
  expect(html).not.toContain("conflict-foot-state");
  expect(html).not.toMatch(/\b[0-9a-f]{8}-[0-9a-f]{4}-/);
});

it("keeps a description a hidden value: masked in the cards, in Was and in the result, never as a switch inside a card", () => {
  const description = {
    ...sides,
    draft: valuesOf({ ...started, description: "Secret plan, mine" }),
    latest: valuesOf({ ...latestTask, description: "Secret plan, theirs" }),
  };
  const html = view({
    rows: conflictRows(description),
    result: resultRows(description, { description: "mine" }),
    choices: { description: "mine" },
  });
  expect(html).not.toContain("Secret plan");
  expect(html).not.toContain("Summarize the three headline changes.");
  expect(html).toContain(
    '<p class="resolution-before">Was <span>Hidden</span></p>',
  );
  expect(html.match(/aria-label="Reveal description"/g)).toHaveLength(1);
  expect(
    html.match(/aria-label="Reveal description in the result"/g),
  ).toHaveLength(1);
  for (const [card] of html.matchAll(
    /<button[^>]*role="radio"[\s\S]*?<\/button>/g,
  ))
    expect(card).not.toContain('role="switch"');
});

it("writes an unset or empty value as words, so a card is never blank", () => {
  const unset = {
    ...sides,
    draft: valuesOf({ ...started, due_at: null, description: "" }),
    base: valuesOf({
      ...started,
      due_at: { kind: "date", date: "2026-11-30" } as never,
    }),
    latest: valuesOf({
      ...started,
      due_at: { kind: "date", date: "2026-12-05" } as never,
    }),
  };
  const rows = conflictRows(unset);
  const due = rows.find(({ key }) => key === "due_at");
  expect({ before: due?.before, mine: due?.mine, latest: due?.latest }).toEqual(
    {
      before: "a time",
      mine: "None",
      latest: "a time",
    },
  );
});

it("starts the choices over when a second refusal names a newer Version", () => {
  const made = { version: 8, choices: { title: "mine" as const } };
  expect(choicesAt(made, 8)).toEqual({ title: "mine" });
  expect(choicesAt(made, 9)).toEqual({});
});

it("names the Version the next save will have, from the latest, and draws Compact as one column", () => {
  const html = view({ latestVersion: 41, compact: true });
  expect(text(html)).toContain("Version 41 Version 42");
  expect(html).toContain('data-layout="compact"');
});

it("holds Save when the host says why, though every overlap is chosen, and says it in place of the count", () => {
  const chosen = {
    choices: { title: "mine" as const },
    result: resultRows(sides, { title: "mine" }),
  };
  const held = view({ ...chosen, hold: "Fix the Series rule first" });
  expect(button(held, "Save resolution")).toContain('disabled=""');
  expect(text(held)).toContain("Fix the Series rule first");
  expect(text(held)).not.toContain("Ready to save");
  const free = view(chosen);
  expect(button(free, "Save resolution")).not.toContain("disabled");
  expect(text(free)).toContain("Ready to save");
  // Offline and pending still say their own state first.
  expect(
    text(
      view({ ...chosen, hold: "Fix the Series rule first", readOnly: true }),
    ),
  ).toContain("Offline (read only)");
});

it("says a newer Version arrived in one plain line under the lede, and nothing else changes", () => {
  const chosen = {
    choices: { title: "mine" as const },
    result: resultRows(sides, { title: "mine" }),
  };
  const html = view({ ...chosen, newer: true });
  expect(html).toContain(
    '<p class="conflict-newer" role="status">A newer Version arrived; saving will show it.</p>',
  );
  // The choice stands and the Version shown is the one being chosen against.
  expect(html).toMatch(/data-choice="mine"[^>]*aria-checked="true"/);
  expect(text(html)).toContain("Version 8 Saved elsewhere");
  expect(text(html)).toContain("Ready to save");
  expect(view(chosen)).not.toContain("conflict-newer");
});

it("says why the view refreshed in one status line under the lede, in the conflict's colour class, and nothing when it did not", () => {
  const html = view({
    refreshed: "Version 4 was accepted before your save. Choose again.",
  });
  expect(html).toContain(
    '<p class="conflict-refreshed" role="status">Version 4 was accepted before your save. Choose again.</p>',
  );
  expect(text(html)).toContain(
    "Another client changed this task while you were editing. Version 4 was accepted before your save. Choose again.",
  );
  expect(view()).not.toContain("conflict-refreshed");
});
