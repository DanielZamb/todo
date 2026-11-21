import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { captureHistory } from "../scripts/electron/rewrite-history-observation.ts";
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

function png(width = 786) {
  const bytes = Buffer.alloc(24);
  Buffer.from("89504e470d0a1a0a", "hex").copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(852, 20);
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

for (const [rule, altered, capture] of [
  ["layout", { ...compact, layout: "full" }, png()],
  ["viewport width", { ...compact, width: 400, viewWidth: 400 }, png(800)],
  ["History width", { ...compact, viewWidth: 375 }, png()],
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
  it(`rejects wrong ${rule} in a captured History view`, async () => {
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
