import { describe, expect, it } from "@effect/vitest";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { hookedReact, mountTree } from "./hook-harness.ts";
import { fixtureTask } from "./task-fixture.ts";
import {
  type MarkdownInline,
  parseMarkdownBlocks,
  parseMarkdownInline,
  safeMarkdownHref,
  toggleMarkdownCheckbox,
} from "./task-markdown-parse.ts";

vi.mock("react", async (importOriginal) =>
  hookedReact(await importOriginal<typeof import("react")>()),
);

const { LeadFields } = await import("./task-editor-lead.tsx");
const { TaskMarkdown } = await import("./task-markdown.tsx");

function stripInlineIds(nodes: readonly MarkdownInline[]): unknown[] {
  return nodes.map((node) => {
    if (node.kind === "text" || node.kind === "code") {
      return { kind: node.kind, value: node.value };
    }
    if (node.kind === "link") {
      return {
        kind: node.kind,
        href: node.href,
        children: stripInlineIds(node.children),
      };
    }
    return { kind: node.kind, children: stripInlineIds(node.children) };
  });
}

describe("task-markdown-parse", () => {
  it("parses headings, formatting, inline code, fenced blocks, lists, quotes, rules, and tables", () => {
    const source = [
      "## Verification Checklist",
      "",
      'Check **Grand Totals**, *fr-CA*, ~~legacy Spire.XLS~~, and `plotVisOnly="0"`.',
      "",
      "- [x] Verify `Total général` after Refresh All",
      "- [ ] Confirm `GLOBAL_ACCOUNTS_ATHENA_OUTPUT` wiring",
      "",
      "1. First step",
      "2. Second step",
      "",
      "> Zero-PII CloudWatch JSON logging",
      "",
      "---",
      "",
      "| Template | Sheets |",
      "| --- | ---: |",
      "| `basic-us` | 15 |",
      "| `global-accounts` | 40 |",
      "",
      "```sh",
      "todo graph --critical",
      "```",
    ].join("\n");

    const blocks = parseMarkdownBlocks(source);
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "blockquote",
      "hr",
      "table",
      "code",
    ]);

    const taskList = blocks[2];
    expect(taskList?.kind).toBe("list");
    if (taskList?.kind === "list") {
      expect(taskList.ordered).toBe(false);
      expect(taskList.items.map((item) => item.checked)).toEqual([true, false]);
      expect(taskList.items.map((item) => item.lineIndex)).toEqual([4, 5]);
    }

    const table = blocks[6];
    expect(table?.kind).toBe("table");
    if (table?.kind === "table") {
      expect(table.headers.map((h) => h.align)).toEqual([null, "right"]);
      expect(table.rows).toHaveLength(2);
    }

    const code = blocks[7];
    expect(code).toMatchObject({
      kind: "code",
      lineIndex: 19,
      language: "sh",
      code: "todo graph --critical",
    });
  });

  it("keeps underscores inside snake_case and CONSTANT_CASE identifiers literal", () => {
    const nodes = parseMarkdownInline(
      "Wire GLOBAL_ACCOUNTS_ATHENA_OUTPUT and full_usage_summary_us cleanly, with _real emphasis_.",
    );
    expect(stripInlineIds(nodes)).toEqual([
      {
        kind: "text",
        value:
          "Wire GLOBAL_ACCOUNTS_ATHENA_OUTPUT and full_usage_summary_us cleanly, with ",
      },
      { kind: "em", children: [{ kind: "text", value: "real emphasis" }] },
      { kind: "text", value: "." },
    ]);
  });

  it("sanitizes Markdown link hrefs strictly to credential-free http/https URLs", () => {
    expect(safeMarkdownHref("https://example.test/docs?a=1#b")).toBe(
      "https://example.test/docs?a=1#b",
    );
    expect(safeMarkdownHref("http://127.0.0.1:4311/health")).toBe(
      "http://127.0.0.1:4311/health",
    );
    expect(safeMarkdownHref("javascript:alert(1)")).toBeUndefined();
    expect(
      safeMarkdownHref("data:text/html,<script>1</script>"),
    ).toBeUndefined();
    expect(safeMarkdownHref("file:///etc/passwd")).toBeUndefined();
    expect(safeMarkdownHref("https://user:pass@example.test/")).toBeUndefined();
    expect(safeMarkdownHref("mailto:test@example.test")).toBeUndefined();

    const unsafe = parseMarkdownInline(
      "[bad](javascript:alert(1)) and [good](https://example.test/spec)",
    );
    expect(
      unsafe.some((n) => n.kind === "link" && n.href.startsWith("java")),
    ).toBe(false);
    expect(stripInlineIds(unsafe)).toContainEqual({
      kind: "link",
      href: "https://example.test/spec",
      children: [{ kind: "text", value: "good" }],
    });
  });

  it("toggles GFM task checkboxes on the targeted line while preserving line endings", () => {
    const input = "- [ ] First\r\n- [x] Second\r\n- [X] Third";
    expect(toggleMarkdownCheckbox(input, 0)).toBe(
      "- [x] First\r\n- [x] Second\r\n- [X] Third",
    );
    expect(toggleMarkdownCheckbox(input, 1)).toBe(
      "- [ ] First\r\n- [ ] Second\r\n- [X] Third",
    );
    expect(toggleMarkdownCheckbox(input, 2)).toBe(
      "- [ ] First\r\n- [x] Second\r\n- [ ] Third",
    );
    expect(toggleMarkdownCheckbox(input, 99)).toBe(input);
  });
});

describe("TaskMarkdown and LeadFields rendering", () => {
  it("escapes raw HTML literally and renders Markdown structure safely", () => {
    const html = renderToStaticMarkup(
      <TaskMarkdown
        content={[
          "### Summary",
          "",
          "Verify `basic-us` <script>alert(1)</script> and [spec](https://example.test/spec).",
          "",
          "- [ ] Check `5/5` Grand Totals",
          "- [x] Lock `#,##0` formats",
        ].join("\n")}
        onToggleCheckbox={() => {}}
      />,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain(
      '<h5 class="task-md-heading" data-level="3">Summary</h5>',
    );
    expect(html).toContain('<code class="task-md-code">basic-us</code>');
    expect(html).toContain('href="https://example.test/spec"');
    expect(html).toContain('aria-label="Check 5/5 Grand Totals"');
    expect(html).toContain('aria-label="Lock #,##0 formats"');
    expect(html).toContain('data-checked=""');
  });

  it("renders Markdown preview at rest in LeadFields while keeping textarea mounted for accessibility and probes", () => {
    const task = fixtureTask({
      description: "Verify **Excel** `Refresh All`.\n\n- [ ] Sign off",
    });
    const html = renderToStaticMarkup(
      <LeadFields
        values={task}
        locked={false}
        active={null}
        onChange={() => {}}
      />,
    );
    expect(html).toContain('data-mode="preview"');
    expect(html).toContain('data-testid="task-description-preview"');
    expect(html).toContain("<strong>Excel</strong>");
    expect(html).toContain('<code class="task-md-code">Refresh All</code>');
    expect(html).toContain('<textarea name="description"');
    expect(html).toContain('aria-label="Edit description"');
  });

  it("renders raw textarea directly when description is empty and hides Edit button when locked", () => {
    const emptyHtml = renderToStaticMarkup(
      <LeadFields
        values={fixtureTask({ description: null })}
        locked={false}
        active={null}
        onChange={() => {}}
      />,
    );
    expect(emptyHtml).toContain('data-mode="edit"');
    expect(emptyHtml).not.toContain('data-testid="task-description-preview"');

    const lockedHtml = renderToStaticMarkup(
      <LeadFields
        values={fixtureTask({ description: "- [ ] Locked check" })}
        locked={true}
        active={null}
        onChange={() => {}}
      />,
    );
    expect(lockedHtml).toContain('data-locked="true"');
    expect(lockedHtml).not.toContain('aria-label="Edit description"');
    expect(lockedHtml).toMatch(
      /<textarea name="description"[^>]*\breadonly=""/,
    );
  });

  it("toggles checkboxes, opens links safely without navigating, and switches between Preview and Edit modes", () => {
    const edits: Array<{ key: string; value: unknown }> = [];
    const opened: string[] = [];
    const task = fixtureTask({
      description:
        "See [Athena spec](https://example.test/athena)\n\n- [ ] Verify `basic-us`\n- [x] Ship engine",
    });

    const tree = mountTree(
      LeadFields as unknown as ComponentType<Record<string, unknown>>,
      {
        values: task,
        locked: false,
        active: null,
        onChange: (key: string, value: unknown) => {
          edits.push({ key, value });
        },
        onOpenLink: (url: string) => {
          opened.push(url);
        },
      },
      new Set([TaskMarkdown]),
    );

    const link = tree.findOne(
      (el) =>
        el.type === "a" && el.props.href === "https://example.test/athena",
    );
    let prevented = false;
    let stopped = false;
    link.props.onClick?.({
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    });
    expect(prevented).toBe(true);
    expect(stopped).toBe(true);
    expect(opened).toEqual(["https://example.test/athena"]);

    const firstBox = tree.findOne(
      (el) => el.props["aria-label"] === "Verify basic-us",
    );
    (
      firstBox.props as {
        onCheckedChange?: (
          checked: boolean,
          details: { event?: Event },
        ) => void;
      }
    ).onCheckedChange?.(true, { event: new Event("click") });
    expect(edits).toEqual([
      {
        key: "description",
        value:
          "See [Athena spec](https://example.test/athena)\n\n- [x] Verify `basic-us`\n- [x] Ship engine",
      },
    ]);

    const editBtn = tree.findOne(
      (el) => el.props["aria-label"] === "Edit description",
    );
    editBtn.props.onClick?.({ stopPropagation() {} });
    expect(
      tree.findOne((el) => el.props["aria-label"] === "Preview description"),
    ).toBeDefined();

    tree
      .findOne((el) => el.props["aria-label"] === "Preview description")
      .props.onClick?.({});
    expect(
      tree.findOne((el) => el.props["aria-label"] === "Edit description"),
    ).toBeDefined();

    tree.unmount();
  });
});
