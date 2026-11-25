import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  cliClientCoreViolations,
  clientCoreHeadlessViolations,
  rendererSandboxBoundaryViolations,
  surfacesAcyclicViolations,
} from "../../../scripts/surfaces-structure-rule.ts";

const repository = join(import.meta.dirname, "..", "..", "..");

function walkCodeFiles(rootDir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(repository, rootDir))) {
    const rel = `${rootDir}/${name}`;
    const full = join(repository, rel);
    if (statSync(full).isDirectory()) {
      out.push(...walkCodeFiles(rel));
    } else if (/\.(?:ts|tsx|mts|cts|js|mjs)$/u.test(name)) {
      out.push(rel);
    }
  }
  return out;
}

function readSurfacesSources() {
  const dirs = [
    "packages/client-core/src",
    "apps/cli/src",
    "apps/electron/src",
    "apps/electron/desktop",
  ];
  return dirs.flatMap((dir) =>
    walkCodeFiles(dir).map((path) => ({
      path,
      text: readFileSync(join(repository, path), "utf8"),
    })),
  );
}

it("passes all four SURFACES structure rules across the real source trees", () => {
  const files = readSurfacesSources();
  expect(
    files.filter((file) => file.path.startsWith("packages/client-core/src/"))
      .length,
  ).toBeGreaterThanOrEqual(40);
  expect(
    files.filter((file) => file.path.startsWith("apps/cli/src/")).length,
  ).toBeGreaterThanOrEqual(70);
  expect(
    files.filter(
      (file) =>
        file.path.startsWith("apps/electron/src/") &&
        !/\.test\./u.test(file.path),
    ).length,
  ).toBeGreaterThanOrEqual(200);
  expect(
    files.filter((file) => file.path.startsWith("apps/electron/desktop/"))
      .length,
  ).toBeGreaterThanOrEqual(30);

  expect(clientCoreHeadlessViolations(files)).toEqual([]);
  expect(rendererSandboxBoundaryViolations(files)).toEqual([]);
  expect(cliClientCoreViolations(files)).toEqual([]);
  expect(surfacesAcyclicViolations(files)).toEqual([]);
});

it("keeps packages/client-core/src headless without UI, Node, or DOM globals", () => {
  expect(
    clientCoreHeadlessViolations([
      {
        path: "packages/client-core/src/bad.ts",
        text: [
          `import { useState } from "react";`,
          `import { app } from "electron";`,
          `import { Button } from "@ui-sdk/react/button";`,
          `import { readFileSync } from "node:fs";`,
          `const loc = window.location.href;`,
          `const title = document.title;`,
          `const token = localStorage.getItem("k");`,
          `const sess = sessionStorage.getItem("s");`,
        ].join("\n"),
      },
    ]),
  ).toEqual([
    "packages/client-core/src/bad.ts imports react",
    "packages/client-core/src/bad.ts imports electron",
    "packages/client-core/src/bad.ts imports @ui-sdk/react/button",
    "packages/client-core/src/bad.ts imports node:fs",
    "packages/client-core/src/bad.ts:5 uses window global",
    "packages/client-core/src/bad.ts:6 uses document global",
    "packages/client-core/src/bad.ts:7 uses localStorage global",
    "packages/client-core/src/bad.ts:8 uses sessionStorage global",
  ]);

  expect(
    clientCoreHeadlessViolations([
      {
        path: "packages/client-core/src/ok.ts",
        text: [
          `// window.location and import "react" in comments are ignored`,
          `/* document.title; localStorage; */`,
          `const url = "http://127.0.0.1:4311/health";`,
          `const field = obj.window.title;`,
          `export const ready = url.length > 0 && Boolean(field);`,
        ].join("\n"),
      },
    ]),
  ).toEqual([]);
});

it("isolates apps/electron/src non-test code behind renderer-safe bridges", () => {
  expect(
    rendererSandboxBoundaryViolations([
      {
        path: "apps/electron/src/bad.ts",
        text: [
          `import { BrowserWindow } from "electron";`,
          `import { readFileSync } from "node:fs";`,
          `import { append } from "@todo/store";`,
          `import { apply } from "@todo/sync";`,
          `import { readCreds } from "../desktop/credentials.ts";`,
        ].join("\n"),
      },
    ]),
  ).toEqual([
    "apps/electron/src/bad.ts imports electron",
    "apps/electron/src/bad.ts imports node:fs",
    "apps/electron/src/bad.ts imports @todo/store",
    "apps/electron/src/bad.ts imports @todo/sync",
    "apps/electron/src/bad.ts imports host desktop module ../desktop/credentials.ts",
  ]);

  expect(
    rendererSandboxBoundaryViolations([
      {
        path: "apps/electron/src/session/connection.ts",
        text: [
          `import type { DesktopBridge } from "../../desktop/bridge.ts";`,
          `import { wideWindowWidth } from "../../desktop/bridge.ts";`,
          `import { createDesktopHttpHost } from "../../desktop/http-host.ts";`,
          `import type { NotificationStatus } from "../../desktop/notifications.ts";`,
        ].join("\n"),
      },
      {
        path: "apps/electron/src/shell/notification-settings.test.tsx",
        text: `import { NOTIFICATION_FAILURE_GUIDANCE } from "../../desktop/notifications.ts";`,
      },
    ]),
  ).toEqual([]);
});

it("keeps apps/cli/src routed through client-core without UI or SQLite imports", () => {
  expect(
    cliClientCoreViolations([
      {
        path: "apps/cli/src/bad.ts",
        text: [
          `import { app } from "electron";`,
          `import React from "react";`,
          `import { Button } from "@ui-sdk/react/button";`,
          `import { openStore } from "@todo/store";`,
          `import { apply } from "@todo/sync";`,
          `import { Database } from "bun:sqlite";`,
        ].join("\n"),
      },
    ]),
  ).toEqual([
    "apps/cli/src/bad.ts imports electron",
    "apps/cli/src/bad.ts imports react",
    "apps/cli/src/bad.ts imports @ui-sdk/react/button",
    "apps/cli/src/bad.ts imports @todo/store",
    "apps/cli/src/bad.ts imports @todo/sync",
    "apps/cli/src/bad.ts imports bun:sqlite",
  ]);

  expect(
    cliClientCoreViolations([
      {
        path: "apps/cli/src/good.ts",
        text: `import { createClient } from "@todo/client-core";\n// import "@todo/store";`,
      },
    ]),
  ).toEqual([]);
});

it("detects runtime relative import cycles while ignoring type-only edges", () => {
  expect(
    surfacesAcyclicViolations([
      {
        path: "apps/cli/src/a.ts",
        text: `import { b } from "./b.ts"; export const a = b + 1;`,
      },
      {
        path: "apps/cli/src/b.ts",
        text: `import { a } from "./a.ts"; export const b = a + 1;`,
      },
    ]),
  ).toEqual(["apps/cli/src/a.ts -> apps/cli/src/b.ts -> apps/cli/src/a.ts"]);

  expect(
    surfacesAcyclicViolations([
      {
        path: "apps/cli/src/a.ts",
        text: `import { b } from "./b.ts"; export type A = { x: number };`,
      },
      {
        path: "apps/cli/src/b.ts",
        text: `import type { A } from "./a.ts";\nimport { type X } from "./a.ts";\nexport const b = 1;`,
      },
    ]),
  ).toEqual([]);
});
