import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";

const indexCss = readFileSync(
  new URL("../src/index.css", import.meta.url),
  "utf8",
);
const graphDir = new URL("../src/graph/", import.meta.url);

it("uses only defined index.css tokens (plus local geometry vars), zero warning/popover tokens, and zero hand-rolled ARIA widget roles", () => {
  const definedVars = new Set(
    [...indexCss.matchAll(/--([a-zA-Z0-9_-]+)\s*:/gu)].map(
      ([, name]) => `--${name}`,
    ),
  );
  const localGeometryVars = new Set([
    "--graph-x",
    "--graph-y",
    "--graph-w",
    "--graph-h",
    "--graph-width",
    "--graph-height",
  ]);
  for (const name of readdirSync(graphDir)) {
    const content = readFileSync(new URL(name, graphDir), "utf8");
    expect(content, `${name} warning/popover check`).not.toMatch(
      /--(?:warning|tint-warning|popover)/u,
    );
    if (name.endsWith(".css")) {
      const used = [
        ...content.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*[),]/gu),
      ].map(([, v]) => v as string);
      for (const variable of used) {
        expect(
          definedVars.has(variable) || localGeometryVars.has(variable),
          `${name} uses undefined CSS variable ${variable}`,
        ).toBe(true);
      }
    }
    if (name.endsWith(".tsx")) {
      expect(content, `${name} hand-rolled ARIA widget role check`).not.toMatch(
        /role\s*=\s*["'](?:dialog|tablist|tab|tabpanel|switch|menu|listbox|toolbar|tree)["']/u,
      );
    }
  }
});
