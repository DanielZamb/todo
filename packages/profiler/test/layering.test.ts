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
    path: relative(".", path),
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
