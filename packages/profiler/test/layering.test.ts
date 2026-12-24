import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "@effect/vitest";
import { profilerLayeringViolations } from "../../../scripts/profiler-layering-rule.ts";

// The profiler never imports the contract (ADR-0009, M6-8 8b): the contract
// imports the profiler's schemas, so the other direction would be a cycle.
const repository = join(import.meta.dirname, "..", "..", "..");
const tracked = (folder: string): string[] =>
  readdirSync(join(repository, folder)).flatMap((name) => {
    const path = join(folder, name);
    return statSync(join(repository, path)).isDirectory()
      ? tracked(path)
      : [path];
  });
const source = (path: string, text: string) => ({
  path: `packages/profiler/src/${path}`,
  text,
});

it("finds no import of the contract in the real profiler tree", () => {
  const files = [
    ...tracked("packages/profiler/src"),
    "packages/profiler/package.json",
  ].map((path) => ({
    path: relative(".", path).replaceAll("\\", "/"),
    text: readFileSync(join(repository, path), "utf8"),
  }));
  expect(files.length).toBeGreaterThan(10);
  // The paths are the repository's own, so the rule's folder test reads them.
  expect(
    files.some(({ path }) =>
      path.startsWith("packages/profiler/src/recorder/"),
    ),
  ).toBe(true);
  expect(
    files.some(({ path }) => path === "packages/profiler/package.json"),
  ).toBe(true);
  expect(profilerLayeringViolations(files)).toEqual([]);
});

it("names every form of import, the recorder folder, a subpath and a type-only import", () => {
  const forms = [
    `import { TodoApi } from "@todo/contract";`,
    `import type { Health } from "@todo/contract";`,
    `import * as contract from "@todo/contract";`,
    `import "@todo/contract";`,
    `export { CONTRACT_ID } from "@todo/contract";`,
    `export * from "@todo/contract";`,
    `const api = await import("@todo/contract");`,
    `const api = require("@todo/contract");`,
    `import { x } from "@todo/contract/provisioning";`,
    `import {\n  TodoApi,\n} from '@todo/contract';`,
    `import { TodoApi } from "@todo/contract"; // the other way round`,
  ];
  for (const form of forms) {
    expect(
      profilerLayeringViolations([source("diagnostics.ts", form)]),
      form,
    ).toHaveLength(1);
    expect(
      profilerLayeringViolations([source("recorder/queue.ts", form)]),
      form,
    ).toHaveLength(1);
  }
});

it("does not mistake a comment, another package or a longer name for the contract", () => {
  const innocent = [
    `// import { TodoApi } from "@todo/contract";`,
    `   * import { TodoApi } from "@todo/contract";`,
    `/* import "@todo/contract"; */`,
    `import { Schema } from "effect";`,
    `import { x } from "@todo/contractual";`,
    `import { y } from "@todo/domain";`,
    `import { z } from "./contract.ts";`,
  ].join("\n");
  expect(
    profilerLayeringViolations([source("diagnostics.ts", innocent)]),
  ).toEqual([]);
});

it("reads only the profiler's source and manifest, and every kind of dependency in the manifest", () => {
  const elsewhere = `import { TodoApi } from "@todo/contract";`;
  expect(
    profilerLayeringViolations([
      { path: "packages/store/src/index.ts", text: elsewhere },
      { path: "packages/profiler/test/layering.test.ts", text: elsewhere },
      { path: "packages/profiler/src/notes.md", text: elsewhere },
    ]),
  ).toEqual([]);
  for (const field of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ])
    expect(
      profilerLayeringViolations([
        {
          path: "packages/profiler/package.json",
          text: JSON.stringify({
            [field]: { "@todo/contract": "workspace:*" },
          }),
        },
      ]),
      field,
    ).toHaveLength(1);
  expect(
    profilerLayeringViolations([
      {
        path: "packages/profiler/package.json",
        text: JSON.stringify({
          dependencies: { effect: "4.1.4", "@todo/domain": "workspace:*" },
        }),
      },
    ]),
  ).toEqual([]);
});

// The other direction: the contract imports the profiler's root only. The
// recorder subpath brings bun:sqlite, bun:ffi and node:worker_threads into
// whatever bundles the contract, the Electron renderer included.
const contractSource = (path: string, text: string) => ({
  path: `packages/contract/src/${path}`,
  text,
});

it("finds in the real contract tree only imports of the profiler's root", () => {
  const files = tracked("packages/contract/src").map((path) => ({
    path: relative(".", path).replaceAll("\\", "/"),
    text: readFileSync(join(repository, path), "utf8"),
  }));
  expect(files.length).toBeGreaterThan(10);
  // The contract does import the profiler, and the rule has read it.
  expect(
    files.some(
      ({ text }) =>
        /from\s*"@todo\/profiler"/.test(text) &&
        !/@todo\/profiler\//.test(text),
    ),
  ).toBe(true);
  expect(profilerLayeringViolations(files)).toEqual([]);
});

it("refuses every form of import of a profiler subpath from the contract's source", () => {
  const subpaths = [
    "@todo/profiler/recorder",
    "@todo/profiler/recorder/index.ts",
    "@todo/profiler/anything",
  ];
  for (const subpath of subpaths) {
    const forms = [
      `import { startRecorder } from "${subpath}";`,
      `import type { Receipt } from "${subpath}";`,
      `import * as recorder from "${subpath}";`,
      `import "${subpath}";`,
      `export { startRecorder } from "${subpath}";`,
      `export * from "${subpath}";`,
      `const recorder = await import("${subpath}");`,
      `const recorder = require("${subpath}");`,
      `import {\n  startRecorder,\n} from '${subpath}';`,
    ];
    for (const form of forms)
      expect(
        profilerLayeringViolations([
          contractSource("http/diagnostics.ts", form),
        ]),
        form,
      ).toHaveLength(1);
  }
  expect(
    profilerLayeringViolations([
      contractSource(
        "x.ts",
        `import { startRecorder } from "../../profiler/src/recorder/index.ts";`,
      ),
    ]),
  ).toHaveLength(1);
});

it("lets the contract import the profiler's root, and everyone else import what they need", () => {
  const root = [
    `import { DiagnosticsSnapshot } from "@todo/profiler";`,
    `import type { SpanSample } from "@todo/profiler";`,
    `export { DiagnosticsSnapshot } from "@todo/profiler";`,
    `import { x } from "@todo/profiler-extra";`,
    `import { y } from "./profiler.ts";`,
    `// import { startRecorder } from "@todo/profiler/recorder";`,
  ].join("\n");
  expect(
    profilerLayeringViolations([contractSource("http/x.ts", root)]),
  ).toEqual([]);
  const recorder = `import { startRecorder } from "@todo/profiler/recorder";`;
  expect(
    profilerLayeringViolations([
      { path: "apps/server/src/lifetime.ts", text: recorder },
      { path: "packages/contract/test/fixture/x.ts", text: recorder },
      { path: "packages/store/src/index.ts", text: recorder },
      { path: "packages/contract/src/notes.md", text: recorder },
    ]),
  ).toEqual([]);
});
