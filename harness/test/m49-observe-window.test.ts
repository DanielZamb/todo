import { describe, expect, it } from "vitest";
import {
  editorExpression,
  listExpression,
} from "../scripts/electron/m4-9/observe-window.ts";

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
        // Header and decoy markup have no Task id; only .task-id-record carries the canonical record id.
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

  it("reads list rows using .task-row-identity code, .task-open aria-label, and .task-row-meta .sr-only status", () => {
    const row = (
      id: string,
      title: string,
      closedLabel?: "Completed" | "Cancelled",
    ) =>
      el("li", { classes: ["task-row"], attrs: { "data-task-id": id } }, [
        el("div", { classes: ["task-row-main"] }, [
          el("button", {
            classes: ["task-open"],
            attrs: { "aria-label": `Open ${title}` },
          }),
          el("div", { classes: ["task-row-meta"] }, [
            el("span", { classes: ["task-project"], text: "inbox" }),
            ...(closedLabel
              ? [el("span", { classes: ["sr-only"], text: closedLabel })]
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
            row("11111111-1111-4111-8111-111111111111", "Open item"),
            row(
              "22222222-2222-4222-8222-222222222222",
              "Done item",
              "Completed",
            ),
            row(
              "33333333-3333-4333-8333-333333333333",
              "Cancelled item",
              "Cancelled",
            ),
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
