import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Task } from "@todo/contract";
import { withScratch } from "../../../harness/src/scratch.ts";
import { linkFolder } from "../../../scripts/test-files.ts";
import { obsidianDestination } from "../src/obsidian-file.ts";
import { obsidianNote } from "../src/obsidian-note.ts";
import {
  renderExport,
  renderReviewMarkdown,
  renderReviewRows,
} from "../src/planning-output.ts";
import type { TaskOutputRow } from "../src/task-output.ts";

const id = (value: string) => Task.fields.id.make(value);
const profile = Task.fields.profile_id.make("fixture");
const at = "2030-11-01T12:00:00Z";
const task = {
  user_id: profile,
  version: Task.fields.version.make(2),
  priority: "P1",
  source: "manual",
  created_at: at,
  updated_at: at,
} as const;
const blocker: TaskOutputRow = {
  view: {
    ...task,
    id: id("blocker"),
    title: "Draft [A]|&",
    status: "done",
    blocks: [id("dependent")],
    depends_on: [],
  },
};
const dependent: TaskOutputRow = {
  day: "2030-11-01",
  view: {
    ...task,
    id: id("dependent"),
    title: "Publish",
    status: "open",
    due_at: "2030-11-02T02:00:00Z",
    depends_on: [id("blocker"), id("outside")],
    blocks: [],
    ready: false,
  },
};
const both = [dependent, blocker];

it("keeps ordered Review table and JSON rows, while empty JSON omits tasks", () => {
  expect(renderReviewRows(both, "daily", "table", at)).toBe(
    "ID\tV\tSTATUS\tPRIO\tTITLE\ndependent\t2\topen\tP1\tPublish\nblocker\t2\tdone\tP1\tDraft [A]|&\n",
  );
  expect(
    JSON.parse(renderReviewRows(both, "weekly", "json", at)),
  ).toMatchObject({
    generated_at: at,
    filters: { review: "weekly" },
    tasks: [
      { id: "dependent", depends_on: ["blocker", "outside"], ready: false },
      { id: "blocker", depends_on: [], blocks: ["dependent"], status: "done" },
    ],
  });
  expect(JSON.parse(renderReviewRows([], "weekly", "json", at))).toEqual({
    generated_at: at,
    filters: { review: "weekly" },
  });
  expect(
    renderReviewMarkdown(
      [
        { name: "Overdue", rows: [] },
        { name: "Scheduled", rows: [dependent] },
      ],
      "daily",
    ),
  ).toBe(
    "# Today\n\n## Overdue\n_None_\n\n## Scheduled\n- [ ] [P1] Publish (id: dependent, v:2) due:2030-11-01\n",
  );
});

it("prints the Jira template in table mode and retains only direct Dependencies in JSON", () => {
  expect(
    renderExport([dependent], "table", at, "id:dependent", "jira-context"),
  ).toBe(
    "# Jira Context\n\n## Summary\n\n- total_tasks: 1\n\n## Tasks\n\n# Tasks\n\n- [ ] [P1] Publish (id: dependent, v:2) due:2030-11-01\n  Depends on: blocker, outside\n\n## Agent Instructions\n\nUse this context and transform into Jira markdown.\n",
  );
  const response = JSON.parse(renderExport(both, "json", at, "all", "default"));
  expect(response).toEqual({
    generated_at: at,
    filters: { scope: "all", template: "default" },
    tasks: [
      {
        ...task,
        id: "dependent",
        title: "Publish",
        status: "open",
        due_at: "2030-11-02T02:00:00Z",
        depends_on: ["blocker", "outside"],
      },
      { ...task, id: "blocker", title: "Draft [A]|&", status: "done" },
    ],
  });
});

it("replaces only the managed block, escapes labels, and includes outside Task anchors", () => {
  const edges = ["blocker", "outside"].map((blocker_id) => ({
    blocker_id: id(blocker_id),
    dependent_id: id("dependent"),
    profile_id: profile,
  }));
  const existing =
    "# My plan\n\n<!-- todo-cli:begin -->\nold\n<!-- todo-cli:end -->\n\n# Journal\n";
  const text = [
    "# My plan",
    "",
    "<!-- todo-cli:begin -->",
    "# CLI Tasks",
    "",
    `Last synced: ${at}`,
    "",
    "# Tasks",
    "",
    "- [ ] [P1] Publish (id: dependent, v:2) due:2030-11-01 ^task-dependent",
    "  Depends on: [[#^task-blocker|Draft &#91;A&#93;&#124;&#38;]], [[#^task-outside|outside]]",
    "- [x] [P1] Draft [A]|& (id: blocker, v:2) ^task-blocker",
    "",
    "Dependencies outside this projection:",
    "- outside ^task-outside",
    "",
    "```mermaid",
    "flowchart TD",
    '  n0["Draft #91;A#93;#124;#38;"]',
    '  n1["Publish"]',
    '  n2["outside"]',
    "  n0 --> n1",
    "  n2 --> n1",
    "```",
    "<!-- todo-cli:end -->",
    "",
    "# Journal",
    "",
  ].join("\n");
  expect(obsidianNote(existing, both, edges, at)).toEqual({
    text,
    outside: ["outside"],
  });
  expect(obsidianNote(text, both, edges, at)).toEqual({
    text,
    outside: ["outside"],
  });
  expect(obsidianNote("# Author", [blocker], [], at)).toEqual({
    text: `# Author\n<!-- todo-cli:begin -->\n# CLI Tasks\n\nLast synced: ${at}\n\n# Tasks\n\n- [x] [P1] Draft [A]|& (id: blocker, v:2)\n<!-- todo-cli:end -->\n`,
    outside: [],
  });
});

it("resolves ordinary in-vault paths and keeps canonical destinations inside the vault", async () => {
  await withScratch("m56-vault-paths", async (root) => {
    const vault = join(root, "vault");
    const inside = join(vault, "notes");
    const other = join(root, "other");
    mkdirSync(inside, { recursive: true });
    mkdirSync(other);
    writeFileSync(join(other, "author.md"), "kept");
    linkFolder(inside, join(vault, "online"));
    linkFolder(other, join(vault, "outside"));
    expect(obsidianDestination(vault, "online/Plan.md")).toEqual({
      path: join(vault, "online/Plan.md"),
      canonicalTarget: join(inside, "Plan.md"),
    });
    for (const file of [
      join(inside, "Plan.md"),
      "../other/author.md",
      "outside/author.md",
    ]) {
      expect(() => obsidianDestination(vault, file)).toThrow(
        "--file must stay inside the canonical vault",
      );
    }
    expect(() => obsidianDestination(" ", "Plan.md")).toThrow(
      "--vault is required",
    );
    expect(readFileSync(join(other, "author.md"), "utf8")).toBe("kept");
  });
});
