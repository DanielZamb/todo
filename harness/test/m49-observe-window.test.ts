import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { displayAllTaskIds } from "../scripts/electron/m4-9/fixture.ts";
import {
  editorExpression,
  interactions,
  listExpression,
  matchesNamePrefix,
} from "../scripts/electron/m4-9/observe-window.ts";
import {
  assertCommitSha,
  PRODUCT_DIFF_PATHS,
  parseRunArgs,
  resolveRunSource,
} from "../scripts/electron/m4-9/run-source.ts";

interface NodeSpec {
  readonly tag: string;
  readonly classes?: readonly string[];
  readonly attrs?: Readonly<Record<string, string>>;
  readonly text?: string;
  readonly value?: string;
  readonly children?: readonly MockElement[];
}

class MockElement {
  readonly tag: string;
  readonly classes: ReadonlySet<string>;
  readonly attrs: Readonly<Record<string, string>>;
  readonly textContent: string;
  readonly value: string | undefined;
  readonly children: readonly MockElement[];

  constructor(spec: NodeSpec) {
    this.tag = spec.tag.toLowerCase();
    this.classes = new Set(spec.classes ?? []);
    this.attrs = spec.attrs ?? {};
    this.value = spec.value;
    this.children = spec.children ?? [];
    this.textContent =
      spec.text ?? this.children.map((child) => child.textContent).join("");
  }

  getAttribute(name: string): string | null {
    return Object.hasOwn(this.attrs, name) ? (this.attrs[name] ?? null) : null;
  }

  matches(compound: string): boolean {
    let rest = compound.trim();
    const tagMatch = /^[a-zA-Z0-9-]+/.exec(rest);
    if (tagMatch) {
      if (this.tag !== tagMatch[0].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest.startsWith(".")) {
        const match = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        const className = match?.[1];
        if (!match || !className || !this.classes.has(className)) return false;
        rest = rest.slice(match[0].length);
        continue;
      }
      if (rest.startsWith("[")) {
        const match = /^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|([^\]]*)))?\]/.exec(
          rest,
        );
        const attrName = match?.[1];
        if (!match || !attrName) return false;
        const expected = match[2] ?? match[3];
        const actual = this.getAttribute(attrName);
        if (actual === null) return false;
        if (expected !== undefined && actual !== expected) return false;
        rest = rest.slice(match[0].length);
        continue;
      }
      throw new Error(`Unsupported selector fragment: ${rest}`);
    }
    return true;
  }

  querySelectorAll(selector: string): MockElement[] {
    const parts = selector.trim().split(/\s+/u);
    const descendants = (node: MockElement): MockElement[] =>
      node.children.flatMap((child) => [child, ...descendants(child)]);

    let candidates: MockElement[] = [this];
    for (const part of parts) {
      const pool = candidates.flatMap((node) => descendants(node));
      const matched = pool.filter((node) => node.matches(part));
      candidates = Array.from(new Set(matched));
    }
    return candidates;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const el = (
  tag: string,
  options: Omit<NodeSpec, "tag" | "children"> = {},
  children: readonly MockElement[] = [],
) => new MockElement({ tag, ...options, children });

function evaluateExpression(
  expression: string,
  document: MockElement,
): unknown {
  return new Function("document", `return ${expression}`)(document);
}

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const readRepoFile = (relativePath: string) =>
  readFileSync(join(repoRoot, relativePath), "utf8");

describe("m4-9 observe-window DOM expressions", () => {
  it("reads editor Task id from .task-id-record code alongside version, title, status, and formBusy", () => {
    const taskId = "20467970-9b47-4547-815c-bfd164f78067";
    const document = el("body", {}, [
      el("section", { attrs: { "aria-labelledby": "task-editor-title" } }, [
        el("header", {}, [
          el("h2", { attrs: { id: "task-editor-title" }, text: "Edit task" }),
          el("p", { classes: ["task-version"] }, [
            el("span", { classes: ["sr-only"], text: "open · " }),
            el("span", { text: "Version 2" }),
          ]),
        ]),
        el("form", { attrs: { "aria-busy": "false" } }, [
          el("textarea", {
            attrs: { name: "title" },
            value: "Review packaged contract",
          }),
        ]),
        el("div", { classes: ["task-editor-record"] }, [
          el("span", { classes: ["task-id-record"] }, [
            el("code", { text: taskId }),
          ]),
        ]),
      ]),
    ]);

    expect(evaluateExpression(editorExpression, document)).toEqual({
      id: taskId,
      title: "Review packaged contract",
      version: 2,
      status: "open",
      formBusy: "false",
    });
  });

  it("prefers .task-id-record code over any unrelated .task-identity decoy inside the editor", () => {
    const taskId = "99999999-1111-4222-8333-444444444444";
    const document = el("body", {}, [
      el("section", { attrs: { "aria-labelledby": "task-editor-title" } }, [
        el("header", {}, [
          el("p", { classes: ["task-version"], text: "done · Version 4" }),
          el("span", { classes: ["task-identity"] }, [
            el("code", { text: "stale-decoy-id" }),
          ]),
        ]),
        el("form", { attrs: { "aria-busy": "true" } }, [
          el("textarea", { attrs: { name: "title" }, value: "Done task" }),
        ]),
        el("div", { classes: ["task-editor-record"] }, [
          el("span", { classes: ["task-identity", "task-id-record"] }, [
            el("code", { text: taskId }),
          ]),
        ]),
      ]),
    ]);

    expect(evaluateExpression(editorExpression, document)).toEqual({
      id: taskId,
      title: "Done task",
      version: 4,
      status: "done",
      formBusy: "true",
    });
  });

  it("returns null from editorExpression when the editor section is closed", () => {
    const document = el("body", {}, [el("main", {})]);
    expect(evaluateExpression(editorExpression, document)).toBeNull();
  });

  it("reads list rows using .task-row-identity code, .task-open aria-label, and .task-row-meta .task-status", () => {
    const row = (
      id: string,
      title: string,
      opts: { statusText?: "done" | "cancelled"; decoySrOnly?: string } = {},
    ) =>
      el("li", { classes: ["task-row"], attrs: { "data-task-id": id } }, [
        el("div", { classes: ["task-row-content"] }, [
          el("button", {
            classes: ["task-open"],
            attrs: { "aria-label": `Open ${title}` },
          }),
          el("div", { classes: ["task-row-meta"] }, [
            el("span", { classes: ["task-project"], text: "inbox" }),
            ...(opts.decoySrOnly
              ? [el("span", { classes: ["sr-only"], text: opts.decoySrOnly })]
              : []),
            ...(opts.statusText
              ? [
                  el("span", {
                    classes: ["task-status"],
                    text: opts.statusText,
                  }),
                ]
              : []),
          ]),
        ]),
        el("div", { classes: ["task-row-actions"] }, [
          el("span", { classes: ["task-row-identity"] }, [
            el("code", { text: id }),
          ]),
        ]),
      ]);

    const document = el("body", {}, [
      el(
        "div",
        {
          classes: ["task-search-result"],
          attrs: { "aria-busy": "false" },
        },
        [
          el("p", { attrs: { role: "alert" }, text: "Transient notice" }),
          el("ul", {}, [
            row("11111111-1111-4111-8111-111111111111", "Open item", {
              decoySrOnly: "Completed",
            }),
            row("22222222-2222-4222-8222-222222222222", "Done item", {
              statusText: "done",
            }),
            row("33333333-3333-4333-8333-333333333333", "Cancelled item", {
              statusText: "cancelled",
            }),
          ]),
        ],
      ),
    ]);

    expect(evaluateExpression(listExpression, document)).toEqual({
      busy: "false",
      alert: "Transient notice",
      rows: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          title: "Open item",
          status: "open",
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          title: "Done item",
          status: "done",
        },
        {
          id: "33333333-3333-4333-8333-333333333333",
          title: "Cancelled item",
          status: "cancelled",
        },
      ],
    });
  });

  it("handles an absent .task-search-result region cleanly", () => {
    const document = el("body", {}, [el("main", {})]);
    expect(evaluateExpression(listExpression, document)).toEqual({
      busy: null,
      alert: null,
      rows: [],
    });
  });
});

describe("m4-9 displayAllTaskIds", () => {
  it("preserves priority group order while sorting each group in UTF-8 byte order without mutating input", () => {
    const p1 = ["z-task", "a-task", "Z-task", "\u00e9-task"];
    const p2 = ["0-p2-earliest-uuid", "9-p2-latest-uuid"];
    const groups = [{ task_ids: p1 }, { task_ids: p2 }];

    expect(displayAllTaskIds(groups)).toEqual([
      "Z-task",
      "a-task",
      "z-task",
      "\u00e9-task",
      "0-p2-earliest-uuid",
      "9-p2-latest-uuid",
    ]);
    expect(p1).toEqual(["z-task", "a-task", "Z-task", "\u00e9-task"]);
    expect(p2).toEqual(["0-p2-earliest-uuid", "9-p2-latest-uuid"]);
  });
});

describe("m4-9 run-source argument and commit resolution", () => {
  const baseSha = "a".repeat(40);
  const treeSha = "b".repeat(40);
  const headSha = "c".repeat(40);
  const baseArgs = [
    "run",
    "/tmp/work",
    "/tmp/electron",
    "/tmp/evidence",
    "large",
    "5",
    "24",
  ];

  it("validates 40-char lowercase commit SHAs", () => {
    expect(assertCommitSha(` ${baseSha}\n`)).toBe(baseSha);
    expect(() => assertCommitSha("a".repeat(39))).toThrow();
    expect(() => assertCommitSha("A".repeat(40))).toThrow();
    expect(() => assertCommitSha("g".repeat(40))).toThrow();
  });

  it("parses default workspace args and optional --source/--dist/--bin flags", () => {
    expect(parseRunArgs(baseArgs)).toEqual({
      mode: "run",
      workspace: "/tmp/work",
      runtime: "/tmp/electron",
      evidence: "/tmp/evidence",
      maybeFixture: "large",
      batchesArg: "5",
      repetitionsArg: "24",
      source: undefined,
      dist: undefined,
      bin: undefined,
    });
    expect(
      parseRunArgs([
        ...baseArgs,
        "--source",
        baseSha,
        `--dist=/tmp/stage/dist`,
        "--bin",
        "/tmp/stage/bin",
      ]),
    ).toMatchObject({
      source: baseSha,
      dist: "/tmp/stage/dist",
      bin: "/tmp/stage/bin",
    });
    expect(() => parseRunArgs([...baseArgs, "--dist", "/tmp/d"])).toThrow();
    expect(() => parseRunArgs([...baseArgs, "--bin", "/tmp/b"])).toThrow();
    expect(() =>
      parseRunArgs([...baseArgs, "--dist", "rel/d", "--bin", "/tmp/b"]),
    ).toThrow();
    expect(() => parseRunArgs([...baseArgs, "--unknown", "x"])).toThrow();
  });

  it("resolves HEAD in-place and enforces clean product tree", () => {
    const calls: (readonly string[])[] = [];
    const resolved = resolveRunSource({
      workspace: "/tmp/work",
      git: (args) => {
        calls.push(args);
        if (args[0] === "rev-parse" && args[1] === "HEAD") return headSha;
        if (args[2] === `${headSha}^{commit}`) return headSha;
        if (args[2] === `${headSha}^{tree}`) return treeSha;
        if (args[0] === "diff") return "";
        throw new Error(`Unexpected git call: ${args.join(" ")}`);
      },
    });
    expect(resolved).toEqual({
      source: headSha,
      sourceTree: treeSha,
      externalArtifacts: false,
      dist: join("/tmp/work", "apps/electron/dist"),
      bin: join("/tmp/work", ".scratch/bin"),
    });
    expect(PRODUCT_DIFF_PATHS).toContain("apps");
    expect(PRODUCT_DIFF_PATHS).toContain("packages");
    expect(PRODUCT_DIFF_PATHS).toContain("pnpm-lock.yaml");
    const diffCall = calls.find((args) => args[0] === "diff");
    expect(diffCall).toEqual(["diff", headSha, "--", ...PRODUCT_DIFF_PATHS]);

    expect(() =>
      resolveRunSource({
        workspace: "/tmp/work",
        source: headSha,
        git: (args) => {
          if (args[2] === `${headSha}^{commit}`) return headSha;
          if (args[2] === `${headSha}^{tree}`) return treeSha;
          if (args[0] === "diff") return "M apps/electron/src/App.tsx";
          throw new Error(`Unexpected git call: ${args.join(" ")}`);
        },
      }),
    ).toThrow();
  });

  it("supports paired external --dist/--bin builds without diffing caller HEAD", () => {
    const resolved = resolveRunSource({
      workspace: "/tmp/work",
      source: baseSha,
      dist: "/tmp/other/dist",
      bin: "/tmp/other/bin",
      git: (args) => {
        if (args[0] === "diff") throw new Error("Must not diff caller HEAD");
        if (args[2] === `${baseSha}^{commit}`) return baseSha;
        if (args[2] === `${baseSha}^{tree}`) return treeSha;
        throw new Error(`Unexpected git call: ${args.join(" ")}`);
      },
    });
    expect(resolved).toEqual({
      source: baseSha,
      sourceTree: treeSha,
      externalArtifacts: true,
      dist: "/tmp/other/dist",
      bin: "/tmp/other/bin",
    });
  });
});

describe("m4-9 renderer source parity (ADR-0010 text scan)", () => {
  it("matches TaskRow, TaskEditor, TaskSearch, Shell, and diagnostic emitters", () => {
    expect(listExpression).not.toContain(".sr-only");
    expect(interactions).toEqual({
      open: "task.selection.pointer",
      title: "editTitle",
      save: "save",
      filter: "applyFilters",
      clear: "clearFilters",
      query: "search",
      back: "closeInspector",
    });

    const taskRow = readRepoFile("apps/electron/src/tasks/task-row.tsx");
    expect(taskRow).toContain('className="task-row"');
    expect(taskRow).toContain('className="task-open"');
    expect(taskRow).toMatch(/aria-label=\{`Open \$\{title\}`\}/u);
    expect(taskRow).toContain('className="task-row-meta"');
    expect(taskRow).toContain('<span className="task-status">');
    expect(taskRow).toContain('task.status === "done" ? "done" : "cancelled"');
    expect(taskRow).not.toContain('"Completed"');
    expect(taskRow).not.toContain('"Cancelled"');

    const rowActions = readRepoFile(
      "apps/electron/src/tasks/task-row-actions.tsx",
    );
    expect(rowActions).toContain('className="task-row-identity"');
    expect(rowActions).toContain("<code>{task.id}</code>");

    const editor = readRepoFile("apps/electron/src/tasks/task-editor.tsx");
    const editorHeader = readRepoFile(
      "apps/electron/src/tasks/task-editor-header.tsx",
    );
    const editorActions = readRepoFile(
      "apps/electron/src/tasks/use-task-editor-actions.ts",
    );
    expect(editor).toContain('className="task-editor"');
    expect(editor).toContain('aria-labelledby="task-editor-title"');
    expect(editorHeader).toContain('className="task-version"');
    expect(editorHeader).toContain('?? "Back to tasks"');
    expect(editor).toContain('label="Save changes"');
    expect(editorActions).toContain('subtype: "save"');
    expect(editor).toContain("aria-busy={backgroundBusy}");

    const lead = readRepoFile("apps/electron/src/tasks/task-editor-lead.tsx");
    expect(lead).toContain('name="title"');

    const taskId = readRepoFile("apps/electron/src/shell/task-id.tsx");
    expect(taskId).toContain("task-id-record");
    expect(taskId).toContain("<code>{id}</code>");

    const search = readRepoFile("apps/electron/src/search/task-search.tsx");
    expect(search).toContain('className="task-search"');
    expect(search).toContain('className="task-search-result"');
    expect(search).toContain("aria-busy={result.pending}");
    expect(search).toContain('role="alert"');
    expect(search).toContain('aria-label="Search tasks"');
    expect(search).toContain("Clear filters");
    expect(search).toContain('subtype: "search"');
    expect(search).toContain('subtype: "applyFilters"');
    expect(search).toContain('subtype: "clearFilters"');

    const display = readRepoFile("apps/electron/src/search/catalog-display.ts");
    expect(display).toContain("export function displayCatalogGroups");
    expect(display).toContain('query.view.name !== "all"');
    expect(display).toContain('query.order !== "planning"');
    expect(display).toContain("new TextEncoder()");

    const workspace = readRepoFile("apps/electron/src/tasks/workspace.tsx");
    expect(workspace).toContain('"task.selection.pointer"');
    expect(workspace).toContain('"closeInspector"');

    const editorInteractions = readRepoFile(
      "apps/electron/src/tasks/task-editor-interactions.ts",
    );
    expect(editorInteractions).toContain('subtype: "editTitle"');

    const access = readRepoFile("apps/electron/src/session/access.tsx");
    expect(access).toContain('"Passphrase"');

    const nav = readRepoFile("apps/electron/src/shell/navigation.tsx");
    expect(nav).toMatch(/aria-label=\{`Profile: \$\{profile\.name\}`\}/u);

    const shell = readRepoFile("apps/electron/src/shell/shell.tsx");
    expect(shell).toContain("data-layout=");

    const app = readRepoFile("apps/electron/src/App.tsx");
    expect(app).toContain('"todo:diagnostic"');
  });

  it("matches prefixed accessible button labels for sidebar/tab/graph controls and sr-only version separator", () => {
    expect(matchesNamePrefix("Today 4", "Today")).toBe(true);
    expect(matchesNamePrefix("Dependencies 2", "Dependencies")).toBe(true);
    expect(matchesNamePrefix("Filters, 1 active", "Filters")).toBe(true);
    expect(
      matchesNamePrefix(
        "Show the whole graph · 5 tasks",
        "Show the whole graph",
      ),
    ).toBe(true);
    expect(matchesNamePrefix("All tasks", "All tasks")).toBe(true);
    expect(matchesNamePrefix("TodayView", "Today")).toBe(false);
    expect(matchesNamePrefix("FiltersExtra", "Filters")).toBe(false);

    const taskVersion = new MockElement({
      tag: "p",
      classes: ["task-version"],
      children: [
        new MockElement({ tag: "span", classes: ["sr-only"], text: "open · " }),
        new MockElement({ tag: "span", text: "Version 2" }),
      ],
    });
    expect(taskVersion.textContent.split(" · Version ")).toEqual(["open", "2"]);
  });
});
