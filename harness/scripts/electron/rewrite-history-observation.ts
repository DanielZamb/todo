import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import type { ChromiumCommands } from "../../src/electron/chromium.ts";

export const readHistoryCapture = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("capture-history"),
    layout: Schema.Literals(["wide", "compact"]),
  }),
);
const readVersion = Schema.Struct({
  kind: Schema.Literal("editor-version"),
  text: Schema.NonEmptyString,
});
export const readEditorVersion = Schema.decodeUnknownSync(readVersion);
const decodeEvaluation = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({ value: Schema.Json }),
  }),
);

export async function evaluate(
  command: ChromiumCommands,
  expression: string,
  signal: AbortSignal,
) {
  return decodeEvaluation(
    await command(
      "Runtime.evaluate",
      { expression, returnByValue: true },
      signal,
    ),
  ).result.value;
}

export const editorVersionExpression = `document
  .querySelector('section[aria-labelledby="task-editor-title"] .task-version')
  ?.textContent ?? null`;

const historyExpression = `(() => {
  const view = document.querySelector('main[aria-label="Task History"]');
  return {
    layout: view.dataset.layout,
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio,
    viewWidth: view.clientWidth,
    cards: Array.from(view.querySelectorAll(".history-records li"), (card) => {
      const time = card.querySelector("time");
      const timestamp = time?.dateTime;
      const formatted = new Intl.DateTimeFormat(undefined, {
        dateStyle: "full", timeStyle: "long"
      }).format(new Date(timestamp));
      return {
        label: card.querySelector("strong")?.textContent,
        relative: time?.textContent,
        timestamp,
        absolute: time?.title,
        tooltipMatches: time?.title === formatted,
        rawOutcomeVisible: /\\d+ · (committed|rejected)/u.test(card.textContent)
      };
    })
  };
})()`;

const readPresentation = Schema.decodeUnknownSync(
  Schema.Struct({
    layout: Schema.Literals(["full", "compact"]),
    width: Schema.Int,
    height: Schema.Int,
    scale: Schema.Number,
    viewWidth: Schema.Int,
    cards: Schema.Array(
      Schema.Struct({
        label: Schema.String,
        relative: Schema.String,
        timestamp: Schema.String,
        absolute: Schema.NonEmptyString,
        tooltipMatches: Schema.Literal(true),
        rawOutcomeVisible: Schema.Literal(false),
      }),
    ),
  }),
);
const readScreenshot = Schema.decodeUnknownSync(
  Schema.Struct({
    data: Schema.NonEmptyString,
  }),
);

export async function captureHistory({
  command,
  layout,
  home,
  signal,
  report,
}: {
  command: ChromiumCommands;
  layout: ReturnType<typeof readHistoryCapture>["layout"];
  home: string;
  signal: AbortSignal;
  report(fields: object): void;
}) {
  const presentation = readPresentation(
    await evaluate(command, historyExpression, signal),
  );
  assert.equal(presentation.layout, layout === "wide" ? "full" : "compact");
  assert.equal(presentation.viewWidth, presentation.width);
  assert.ok(
    layout === "wide" ? presentation.width >= 680 : presentation.width === 393,
  );
  assert.deepEqual(
    presentation.cards.map(({ label, relative }) => [label, relative]),
    [
      ["Completed", "Just now"],
      ["Edited", "Just now"],
      ["Created", "Just now"],
    ],
  );
  const snapshot = readScreenshot(
    await command(
      "Page.captureScreenshot",
      {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: false,
      },
      signal,
    ),
  );
  const png = Buffer.from(snapshot.data, "base64");
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const pixelWidth = png.readUInt32BE(16);
  const pixelHeight = png.readUInt32BE(20);
  assert.ok(
    pixelWidth === presentation.width ||
      pixelWidth === presentation.width * presentation.scale,
  );
  assert.ok(
    pixelHeight === presentation.height ||
      pixelHeight === presentation.height * presentation.scale,
  );
  writeFileSync(join(home, `history-${layout}.png`), png, {
    flag: "wx",
    mode: 0o600,
  });
  report({
    kind: "history-presentation",
    ...presentation,
    pixelWidth,
    pixelHeight,
  });
  return {
    kind: "capture-history",
    layout,
    labels: presentation.cards.map(({ label }) => label),
  };
}
