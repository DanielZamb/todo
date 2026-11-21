import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { authWindow, object } from "./auth-window.ts";

function measureLayout() {
  const field = document.querySelector<HTMLElement>(
    '[aria-label="Search tasks"]',
  );
  const pulses = document.querySelector<HTMLElement>(".shell-pulses");
  const group = document.querySelector<HTMLElement>(
    ".task-search-result section",
  );
  if (!field || !pulses || !group) throw new Error("Missing search layout.");
  const style = getComputedStyle(field);
  const width = Number.parseFloat(style.outlineWidth);
  const offset = Number.parseFloat(style.outlineOffset);
  const box = field.getBoundingClientRect().toJSON();
  const spread = width + offset;
  const outer = {
    top: box.top - spread,
    right: box.right + spread,
    bottom: box.bottom + spread,
    left: box.left - spread,
  };
  const clipping = [];
  const clips = /^(?:auto|scroll|hidden|clip|overlay)$/u;
  for (
    let ancestor = field.parentElement;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    const style = getComputedStyle(ancestor);
    const x = clips.test(style.overflowX);
    const y = clips.test(style.overflowY);
    if (!x && !y) continue;
    const { top, left } = ancestor.getBoundingClientRect();
    const limits = {
      top: top + ancestor.clientTop,
      left: left + ancestor.clientLeft,
      right: left + ancestor.clientLeft + ancestor.clientWidth,
      bottom: top + ancestor.clientTop + ancestor.clientHeight,
    };
    clipping.push({
      ancestor: ancestor.className || ancestor.tagName,
      x,
      y,
      limits,
      contains:
        (!x || (outer.left >= limits.left && outer.right <= limits.right)) &&
        (!y || (outer.top >= limits.top && outer.bottom <= limits.bottom)),
    });
  }
  return {
    appearance: document.documentElement.dataset.appearance,
    focused:
      field === document.activeElement && field.matches(":focus-visible"),
    outline: {
      width,
      offset,
      style: style.outlineStyle,
      color: style.outlineColor,
    },
    field: box,
    outer,
    clipping,
    fits: clipping.every(({ contains }) => contains),
    gaps: {
      pulseToField: box.top - pulses.getBoundingClientRect().bottom,
      fieldToGroup: group.getBoundingClientRect().top - box.bottom,
    },
  };
}

function measureColor(
  selector: string,
  channel: "color" | "outlineColor" = "color",
) {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error("Missing search color sample.");
  const style = getComputedStyle(element);
  const foreground = style[channel];
  const background = style.backgroundColor;
  const token = getComputedStyle(document.documentElement)
    .getPropertyValue("--search-highlight-foreground")
    .trim();
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", {
    colorSpace: "srgb",
    willReadFrequently: true,
  });
  if (!context) throw new Error("Missing sRGB color conversion.");
  function channels(color: string) {
    if (!context) throw new Error("Missing color conversion context.");
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  }
  function luminance([red = 0, green = 0, blue = 0]: number[]) {
    const linear = (value: number) => {
      const srgb = value / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    };
    return (
      0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    );
  }
  const foregroundRgba = channels(foreground);
  const backgroundRgba = channels(background);
  if (foregroundRgba[3] !== 255 || backgroundRgba[3] !== 255)
    throw new Error("Search color samples must be opaque.");
  const light = luminance(foregroundRgba);
  const dark = luminance(backgroundRgba);
  return {
    foreground,
    background,
    foregroundRgba,
    backgroundRgba,
    token,
    usesToken:
      token !== "" &&
      JSON.stringify(channels(token)) === JSON.stringify(foregroundRgba),
    ratio: (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05),
  };
}

type Probe = Parameters<typeof authWindow>;

export async function probeSearchAppearance({
  send,
  entry,
  signal,
  home,
  report,
}: {
  send: Probe[0];
  entry: Probe[1];
  signal: Probe[2];
  home: string;
  report: (value: object) => void;
}) {
  const win = await authWindow(send, entry, signal);
  const input = object(
    JSON.parse(await readFile(join(home, "auth-input.json"), "utf8")),
  );
  assert.equal(typeof input.passphrase, "string");
  await win.fill("Passphrase", input.passphrase);
  await win.key("Enter");
  await win.click("button", "Search work");

  const failures: string[] = [];
  for (const [appearance, radio] of [
    ["light", "Light appearance"],
    ["dark", "Dark appearance"],
  ] as const) {
    await win.click("button", "Settings");
    await win.click("radio", radio);
    await win.click("button", "All tasks 4");

    async function sample(text: string, selector: string, marked: string) {
      await win.fill("Search tasks", text);
      await win.waitFor(
        async () =>
          (await win.evaluate(
            `document.querySelector(${JSON.stringify(selector)})?.textContent`,
          )) === marked,
        `Expected the live ${appearance} search result ${marked}.`,
      );
      return object(
        await win.evaluate(
          `(${measureColor.toString()})(${JSON.stringify(selector)})`,
        ),
      );
    }

    const title = await sample(
      "STRASSE",
      ".task-open .task-search-match",
      "Straße",
    );
    const layout = object(
      await win.evaluate(`(${measureLayout.toString()})()`),
    );
    const ring = object(
      await win.evaluate(
        `(${measureColor.toString()})('[data-slot="token-input-editor"]', "outlineColor")`,
      ),
    );
    const description = await sample(
      '"cafe"',
      ".task-search-excerpt .task-search-match",
      "Cafe\u0301",
    );
    report({
      kind: "search-appearance",
      appearance,
      title,
      description,
      layout,
      ring,
    });
    assert.equal(layout.appearance, appearance);
    if (
      !layout.focused ||
      !layout.fits ||
      layout.outline.width !== 2 ||
      layout.outline.offset !== 2 ||
      layout.outline.style !== "solid" ||
      ring.ratio < 3
    )
      failures.push(`focus-ring:${appearance}`);
    if (
      Math.abs(layout.gaps.pulseToField - 28) > 0.5 ||
      Math.abs(layout.gaps.fieldToGroup - 16) > 0.5
    )
      failures.push(`toolbar-spacing:${appearance}`);
    if (
      !title.usesToken ||
      !description.usesToken ||
      title.ratio < 4.5 ||
      description.ratio < 4.5
    )
      failures.push(`mark-foreground:${appearance}`);
  }
  assert.deepEqual(
    failures,
    [],
    `Search appearance failed: ${failures.join(", ")}`,
  );
}
