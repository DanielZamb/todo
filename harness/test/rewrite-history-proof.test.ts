import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  captureHistory,
  editorVersionExpression,
  historyExpression,
} from "../scripts/electron/rewrite-history-observation.ts";
import type { ChromiumCommands } from "../src/electron/chromium.ts";
import { withScratch } from "../src/scratch.ts";

const expectedLabels = ["Completed", "Edited", "Created"];
const cards = expectedLabels.map((label) => ({
  label,
  relative: "Just now",
  timestamp: "2026-01-01T00:00:00.000Z",
  absolute: "Wednesday, December 31, 2025 at 7:00:00 PM GMT-5",
  tooltipMatches: true,
  rawOutcomeVisible: false,
}));
const compact = {
  layout: "compact",
  width: 393,
  height: 426,
  scale: 2,
  viewWidth: 393,
  cards,
};
const wide = {
  layout: "full",
  width: 1100,
  height: 718,
  scale: 2,
  viewWidth: 678,
  besideDetails: {
    detailWidth: 420,
    recordLeftOfDetail: true,
    listHidden: true,
  },
  cards,
};

function png(width = 786, height = 852) {
  const bytes = Buffer.alloc(24);
  Buffer.from("89504e470d0a1a0a", "hex").copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

const badSignature = png();
badSignature.fill(0, 0, 8);

function command(presentation: object, capture = png()): ChromiumCommands {
  return async (method) => {
    if (method === "Runtime.evaluate")
      return { result: { value: presentation } };
    expect(method).toBe("Page.captureScreenshot");
    return { data: capture.toString("base64") };
  };
}

it("records Compact History at its own viewport and captures the received PNG", async () => {
  await withScratch("m48-capture", async (home) => {
    const capture = png();
    const receipts: object[] = [];
    await expect(
      captureHistory({
        command: command(compact, capture),
        layout: "compact",
        home,
        signal: AbortSignal.timeout(1000),
        report: (observation) => receipts.push(observation),
      }),
    ).resolves.toEqual({
      kind: "capture-history",
      layout: "compact",
      labels: ["Completed", "Edited", "Created"],
    });
    expect(receipts).toEqual([
      {
        kind: "history-presentation",
        ...compact,
        pixelWidth: 786,
        pixelHeight: 852,
      },
    ]);
    expect(readFileSync(join(home, "history-compact.png"))).toEqual(capture);
  });
});

it("records Wide History beside Task details (R2 split pane) and captures the received PNG", async () => {
  await withScratch("m48-capture", async (home) => {
    const capture = png(2200, 1436);
    const receipts: object[] = [];
    await expect(
      captureHistory({
        command: command(wide, capture),
        layout: "wide",
        home,
        signal: AbortSignal.timeout(1000),
        report: (observation) => receipts.push(observation),
      }),
    ).resolves.toEqual({
      kind: "capture-history",
      layout: "wide",
      labels: ["Completed", "Edited", "Created"],
    });
    expect(receipts).toEqual([
      {
        kind: "history-presentation",
        ...wide,
        pixelWidth: 2200,
        pixelHeight: 1436,
      },
    ]);
    expect(readFileSync(join(home, "history-wide.png"))).toEqual(capture);
  });
});

for (const [rule, altered, capture] of [
  ["layout", { ...compact, layout: "full" }, png()],
  ["viewport width", { ...compact, width: 400, viewWidth: 400 }, png(800)],
  ["History width", { ...compact, viewWidth: 375 }, png()],
  [
    "unexpected besideDetails in compact",
    {
      ...compact,
      besideDetails: {
        detailWidth: 0,
        recordLeftOfDetail: false,
        listHidden: false,
      },
    },
    png(),
  ],
  [
    "tooltip",
    {
      ...compact,
      cards: cards.map((card) => ({ ...card, tooltipMatches: false })),
    },
    png(),
  ],
  [
    "raw policy text",
    {
      ...compact,
      cards: cards.map((card) => ({ ...card, rawOutcomeVisible: true })),
    },
    png(),
  ],
  ["card labels", { ...compact, cards: [...cards].reverse() }, png()],
  ["pixel width", compact, png(785)],
  ["PNG signature", compact, badSignature],
] as const)
  it(`rejects wrong ${rule} in a captured Compact History view`, async () => {
    await withScratch("m48-capture", async (home) => {
      await expect(
        captureHistory({
          command: command(altered, capture),
          layout: "compact",
          home,
          signal: AbortSignal.timeout(1000),
          report() {},
        }),
      ).rejects.toThrow();
    });
  });

for (const [rule, altered, capture] of [
  [
    "full width instead of split pane",
    { ...wide, viewWidth: 1100 },
    png(2200, 1436),
  ],
  [
    "missing besideDetails",
    (() => {
      const { besideDetails: _omitted, ...rest } = wide;
      return rest;
    })(),
    png(2200, 1436),
  ],
  [
    "zero detailWidth",
    {
      ...wide,
      viewWidth: 1098,
      besideDetails: { ...wide.besideDetails, detailWidth: 0 },
    },
    png(2200, 1436),
  ],
  [
    "record not left of details",
    {
      ...wide,
      besideDetails: { ...wide.besideDetails, recordLeftOfDetail: false },
    },
    png(2200, 1436),
  ],
  [
    "main list still visible",
    { ...wide, besideDetails: { ...wide.besideDetails, listHidden: false } },
    png(2200, 1436),
  ],
  [
    "narrow viewport",
    {
      ...wide,
      width: 679,
      viewWidth: 357,
      besideDetails: { ...wide.besideDetails, detailWidth: 320 },
    },
    png(1358, 1436),
  ],
  ["combined width gap", { ...wide, viewWidth: 500 }, png(2200, 1436)],
] as const)
  it(`rejects wrong ${rule} in a captured Wide History view`, async () => {
    await withScratch("m48-capture", async (home) => {
      await expect(
        captureHistory({
          command: command(altered, capture),
          layout: "wide",
          home,
          signal: AbortSignal.timeout(1000),
          report() {},
        }),
      ).rejects.toThrow();
    });
  });

type DomSpec = {
  readonly tag: string;
  readonly classes?: readonly string[];
  readonly attrs?: Readonly<Record<string, string>>;
  readonly dataset?: Readonly<Record<string, string>>;
  readonly text?: string;
  readonly dateTime?: string;
  readonly title?: string;
  readonly hidden?: boolean;
  readonly clientWidth?: number;
  readonly rect?: {
    readonly left: number;
    readonly right: number;
    readonly width: number;
  };
  readonly children?: readonly DomNode[];
};

class DomNode {
  readonly tag: string;
  readonly classes: ReadonlySet<string>;
  readonly attrs: Readonly<Record<string, string>>;
  readonly dataset: Readonly<Record<string, string>>;
  readonly textContent: string;
  readonly dateTime: string | undefined;
  readonly title: string | undefined;
  readonly hidden: boolean;
  readonly clientWidth: number;
  readonly rect: {
    readonly left: number;
    readonly right: number;
    readonly width: number;
  };
  readonly children: readonly DomNode[];

  constructor(spec: DomSpec) {
    this.tag = spec.tag.toLowerCase();
    this.classes = new Set(spec.classes ?? []);
    this.attrs = spec.attrs ?? {};
    this.dataset = spec.dataset ?? {};
    this.dateTime = spec.dateTime;
    this.title = spec.title;
    this.hidden = spec.hidden ?? false;
    this.clientWidth = spec.clientWidth ?? 0;
    this.rect = spec.rect ?? { left: 0, right: 0, width: 0 };
    this.children = spec.children ?? [];
    this.textContent =
      spec.text ?? this.children.map((child) => child.textContent).join("");
  }

  getBoundingClientRect() {
    return this.rect;
  }

  matches(simple: string): boolean {
    let rest = simple.trim();
    const tagMatch = /^[a-zA-Z0-9-]+/.exec(rest);
    if (tagMatch) {
      if (this.tag !== tagMatch[0].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length > 0) {
      if (rest.startsWith(".")) {
        const match = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!match?.[1] || !this.classes.has(match[1])) return false;
        rest = rest.slice(match[0].length);
        continue;
      }
      if (rest.startsWith("[")) {
        const match = /^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|([^\]]*)))?\]/.exec(
          rest,
        );
        if (!match?.[1]) return false;
        const expected = match[2] ?? match[3];
        const actual = this.attrs[match[1]];
        if (actual === undefined) return false;
        if (expected !== undefined && actual !== expected) return false;
        rest = rest.slice(match[0].length);
        continue;
      }
      throw new Error(`Unsupported selector part: ${rest}`);
    }
    return true;
  }

  querySelectorAll(selector: string): DomNode[] {
    const tokens = selector.trim().match(/(?:[^\s[\]]|\[[^\]]*\])+/gu) ?? [];
    const descendants = (node: DomNode): DomNode[] =>
      node.children.flatMap((child) => [child, ...descendants(child)]);
    let pool: DomNode[] = [this];
    let directChild = false;
    for (const token of tokens) {
      if (token === ">") {
        directChild = true;
        continue;
      }
      const next = pool.flatMap((node) =>
        (directChild ? node.children : descendants(node)).filter((candidate) =>
          candidate.matches(token),
        ),
      );
      pool = Array.from(new Set(next));
      directChild = false;
    }
    return pool;
  }

  querySelector(selector: string): DomNode | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const node = (
  tag: string,
  options: Omit<DomSpec, "tag" | "children"> = {},
  children: readonly DomNode[] = [],
) => new DomNode({ tag, ...options, children });

function evalHistoryDom(
  doc: DomNode,
  win: { innerWidth: number; innerHeight: number; devicePixelRatio: number },
) {
  return new Function("document", "window", `return ${historyExpression}`)(
    doc,
    win,
  );
}

function historyCard(
  label: string,
  timestamp: string,
  extraChildren: readonly DomNode[] = [],
) {
  const absolute = new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeStyle: "long",
  }).format(new Date(timestamp));
  return node("li", {}, [
    node("strong", { text: label }),
    node("time", { text: "Just now", dateTime: timestamp, title: absolute }),
    ...extraChildren,
  ]);
}

it("evaluates historyExpression on Wide R2 split-pane DOM and ignores nested witness <li> elements", () => {
  const ts = "2026-01-01T00:00:00.000Z";
  const doc = node("body", {}, [
    node("main", { classes: ["shell-pane"], hidden: true }),
    node("div", { classes: ["shell-record"] }, [
      node(
        "main",
        {
          classes: ["history-view"],
          attrs: { "aria-label": "Task History" },
          dataset: { layout: "full" },
          clientWidth: 678,
          rect: { left: 0, right: 678, width: 678 },
        },
        [
          node("ol", { classes: ["history-records"] }, [
            historyCard("Completed", ts, [
              node("div", { classes: ["revert-refusal"] }, [
                node("ul", {}, [node("li", { text: "Witness task (open)" })]),
              ]),
            ]),
            historyCard("Edited", ts),
            historyCard("Created", ts),
          ]),
        ],
      ),
    ]),
    node("aside", {
      classes: ["shell-detail"],
      rect: { left: 680, right: 1100, width: 420 },
    }),
  ]);

  const observed = evalHistoryDom(doc, {
    innerWidth: 1100,
    innerHeight: 718,
    devicePixelRatio: 2,
  }) as {
    layout: string;
    viewWidth: number;
    besideDetails?: object;
    cards: Array<{
      label: string;
      tooltipMatches: boolean;
      rawOutcomeVisible: boolean;
    }>;
  };

  expect(observed.layout).toBe("full");
  expect(observed.viewWidth).toBe(678);
  expect(observed.besideDetails).toEqual({
    detailWidth: 420,
    recordLeftOfDetail: true,
    listHidden: true,
  });
  expect(observed.cards).toHaveLength(3);
  expect(observed.cards.map((c) => c.label)).toEqual([
    "Completed",
    "Edited",
    "Created",
  ]);
  expect(
    observed.cards.every((c) => c.tooltipMatches && !c.rawOutcomeVisible),
  ).toBe(true);
});

it("evaluates historyExpression on Compact overWindow DOM and reads editorVersionExpression", () => {
  const ts = "2026-01-01T00:00:00.000Z";
  const compactDoc = node("body", {}, [
    node("div", { hidden: true }, [node("main", { classes: ["shell-pane"] })]),
    node(
      "main",
      {
        classes: ["history-view"],
        attrs: { "aria-label": "Task History" },
        dataset: { layout: "compact" },
        clientWidth: 393,
        rect: { left: 0, right: 393, width: 393 },
      },
      [
        node("ol", { classes: ["history-records"] }, [
          historyCard("Completed", ts),
          historyCard("Edited", ts),
          historyCard("Created", ts),
        ]),
      ],
    ),
  ]);
  const observed = evalHistoryDom(compactDoc, {
    innerWidth: 393,
    innerHeight: 426,
    devicePixelRatio: 2,
  }) as Record<string, unknown>;
  expect(observed.layout).toBe("compact");
  expect(observed.viewWidth).toBe(393);
  expect("besideDetails" in observed).toBe(false);

  const editorDoc = node("body", {}, [
    node("section", { attrs: { "aria-labelledby": "task-editor-title" } }, [
      node("p", { classes: ["task-version"] }, [
        node("span", { classes: ["sr-only"], text: "done · " }),
        node("span", { text: "Version 3" }),
      ]),
    ]),
  ]);
  const versionText = new Function(
    "document",
    `return ${editorVersionExpression}`,
  )(editorDoc);
  expect(versionText).toBe("done · Version 3");
});
