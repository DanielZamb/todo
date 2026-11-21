import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

export const packageDirectory = fileURLToPath(new URL("..", import.meta.url));

export type ScratchCase =
  | "shell"
  | "stock"
  | "controlled"
  | "external"
  | "renderer"
  | "auth-baseline"
  | "auth-stock"
  | "auth-visual"
  | "task-stock"
  | "task-stock-tokens"
  | "task-details-stock"
  | "auth-controlled"
  | "search-fixture"
  | "search-stock"
  | "search-appearance"
  | "renderer-fixture"
  | "interrupted";

export function isRendererCase(scenario: ScratchCase) {
  return (
    scenario === "renderer" ||
    scenario === "renderer-fixture" ||
    scenario === "search-fixture" ||
    scenario === "search-stock" ||
    scenario === "search-appearance" ||
    scenario.startsWith("auth-") ||
    scenario === "task-stock" ||
    scenario === "task-stock-tokens" ||
    scenario === "task-details-stock"
  );
}

export async function digest(file: string) {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

export async function scratchApp(
  root: string,
  scenario: ScratchCase,
  plugins: Plugin[] = [],
) {
  if (scenario === "shell" || scenario === "interrupted")
    return packageDirectory;
  const fixture = join(root, "app");
  const desktop = join(fixture, "dist", "desktop");
  const renderer = join(fixture, "dist", "renderer");
  await mkdir(desktop, { recursive: true, mode: 0o700 });
  await mkdir(renderer, { recursive: true, mode: 0o700 });
  for (const name of ["main.cjs", "preload.cjs"])
    await copyFile(
      join(packageDirectory, "dist", "desktop", name),
      join(desktop, name),
    );
  const rendererCase = isRendererCase(scenario);
  await writeFile(
    join(fixture, "package.json"),
    JSON.stringify({
      name: "todo-scratch-test-window",
      main: rendererCase
        ? scenario === "search-fixture" || scenario === "search-appearance"
          ? "dist/desktop/search-fixture-host.cjs"
          : "dist/desktop/renderer-host.cjs"
        : "dist/desktop/main.cjs",
    }),
  );
  if (rendererCase) {
    await copyFile(
      join(packageDirectory, "test/renderer-host.cjs"),
      join(desktop, "renderer-host.cjs"),
    );
    if (scenario === "search-fixture" || scenario === "search-appearance")
      await copyFile(
        join(packageDirectory, "test/search-fixture-host.cjs"),
        join(desktop, "search-fixture-host.cjs"),
      );
    if (
      scenario === "renderer-fixture" ||
      scenario === "auth-controlled" ||
      scenario === "search-fixture"
    ) {
      const { build } = await import("vite");
      await build({
        configFile: join(packageDirectory, "vite.config.ts"),
        root: join(
          packageDirectory,
          "test/fixtures",
          scenario === "auth-controlled"
            ? "auth"
            : scenario === "search-fixture"
              ? "search"
              : "renderer",
        ),
        plugins,
        build: { outDir: renderer },
      });
    } else {
      await cp(join(packageDirectory, "dist/renderer"), renderer, {
        recursive: true,
      });
    }
    return fixture;
  }
  await writeFile(
    join(renderer, "index.html"),
    `<!doctype html>
<html lang="en" data-scenario="${scenario}">
<head><meta charset="utf-8"><title>Todo Desktop test window</title></head>
<body>
<main><h1>Todo Desktop scratch test</h1><p id="result">Running preload checks.</p></main>
<script type="module" src="./scratch-renderer.js"></script>
</body>
</html>`,
  );
  const bundle = await Bun.build({
    entrypoints: [join(packageDirectory, "test", "scratch-renderer.ts")],
    target: "browser",
    outdir: renderer,
  });
  assert.equal(bundle.success, true, bundle.logs.join("\n"));
  return fixture;
}
