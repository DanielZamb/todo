import { expect, it } from "@effect/vitest";
import {
  binderChains,
  renderLeased,
  type Tree,
  testsReachingBinders,
} from "../src/binder-reach.ts";

// Which test files reach a binder of port 14310 (P1 13717444): by what a file uses, not by what it imports. Each case is a small
// virtual tree, so that the reading is shown on literal expected chains.
const tree = (files: Record<string, string>): Tree =>
  new Map(Object.entries(files));
const isolation = [
  "export async function proveIsolation() {}",
  "export async function prepareIsolation() {}",
  'export const sandboxExec = "/usr/bin/sandbox-exec";',
].join("\n");
const base = { "harness/src/isolation.ts": isolation };
const chain = (files: Record<string, string>, test: string) =>
  binderChains(tree({ ...base, ...files })).get(test);

it("reaches a binder the test uses itself, and says where", () => {
  expect(
    chain(
      {
        "harness/test/a.test.ts":
          'import { proveIsolation } from "../src/isolation.ts";\nit("x", async () => { await proveIsolation(); });',
      },
      "harness/test/a.test.ts",
    ),
  ).toEqual([
    "harness/test/a.test.ts",
    "harness/src/isolation.ts#proveIsolation",
  ]);
});

it("reaches prepareIsolation as well", () => {
  expect(
    chain(
      {
        "harness/test/a.test.ts":
          'import { prepareIsolation } from "../src/isolation.ts";\nprepareIsolation();',
      },
      "harness/test/a.test.ts",
    ),
  ).toEqual([
    "harness/test/a.test.ts",
    "harness/src/isolation.ts#prepareIsolation",
  ]);
});

it("does not reach a binder that is imported and never used", () => {
  expect(
    chain(
      {
        "harness/test/a.test.ts":
          'import { proveIsolation } from "../src/isolation.ts";\nit("x", () => {});',
      },
      "harness/test/a.test.ts",
    ),
  ).toBeUndefined();
});

it("does not reach a binder through a name that does not run the controls", () => {
  expect(
    chain(
      {
        "harness/test/a.test.ts":
          'import { sandboxExec } from "../src/isolation.ts";\nit("x", () => { expect(sandboxExec).toBe("x"); });',
      },
      "harness/test/a.test.ts",
    ),
  ).toBeUndefined();
});

it("follows a name through a barrel to the module that defines it, and no further", () => {
  const files = {
    "harness/src/index.ts":
      'export { withRunner } from "./runner.ts";\nexport { plain } from "./plain.ts";',
    "harness/src/runner.ts":
      'import { proveIsolation } from "./isolation.ts";\nexport const withRunner = () => proveIsolation();',
    "harness/src/plain.ts": "export const plain = 1;",
    "harness/test/uses-plain.test.ts":
      'import { plain } from "../src/index.ts";\nit("x", () => { expect(plain).toBe(1); });',
    "harness/test/uses-runner.test.ts":
      'import { withRunner } from "../src/index.ts";\nit("x", () => withRunner());',
  };
  expect(testsReachingBinders(tree({ ...base, ...files }))).toEqual([
    "harness/test/uses-runner.test.ts",
  ]);
  expect(chain(files, "harness/test/uses-runner.test.ts")).toEqual([
    "harness/test/uses-runner.test.ts",
    "harness/src/runner.ts",
    "harness/src/isolation.ts#proveIsolation",
  ]);
});

it("follows a star re-export to the module that defines the name", () => {
  const files = {
    "harness/src/index.ts": 'export * from "./runner.ts";',
    "harness/src/runner.ts":
      'import { proveIsolation } from "./isolation.ts";\nexport const withRunner = () => proveIsolation();',
    "harness/test/a.test.ts":
      'import { withRunner } from "../src/index.ts";\nwithRunner();',
  };
  expect(chain(files, "harness/test/a.test.ts")).toEqual([
    "harness/test/a.test.ts",
    "harness/src/runner.ts",
    "harness/src/isolation.ts#proveIsolation",
  ]);
});

it("follows an alias, a namespace import and a dynamic import", () => {
  const aliased = chain(
    {
      "harness/test/a.test.ts":
        'import { proveIsolation as prove } from "../src/isolation.ts";\nprove();',
    },
    "harness/test/a.test.ts",
  );
  expect(aliased).toEqual([
    "harness/test/a.test.ts",
    "harness/src/isolation.ts#proveIsolation",
  ]);
  const namespace = chain(
    {
      "harness/test/a.test.ts":
        'import * as isolation from "../src/isolation.ts";\nisolation.proveIsolation();',
    },
    "harness/test/a.test.ts",
  );
  expect(namespace?.at(-1)).toMatch(/^harness\/src\/isolation\.ts#/u);
  const dynamic = chain(
    {
      "harness/src/runner.ts":
        'import { proveIsolation } from "./isolation.ts";\nexport const run = () => proveIsolation();',
      "harness/test/a.test.ts":
        'it("x", async () => { await import("../src/runner.ts"); });',
    },
    "harness/test/a.test.ts",
  );
  expect(dynamic).toEqual([
    "harness/test/a.test.ts",
    "harness/src/runner.ts",
    "harness/src/isolation.ts#proveIsolation",
  ]);
});

it("ignores type imports, comments and strings", () => {
  expect(
    testsReachingBinders(
      tree({
        ...base,
        "harness/test/types.test.ts":
          'import type { proveIsolation } from "../src/isolation.ts";\nit("x", () => {});',
        "harness/test/named-type.test.ts":
          'import { type prepareIsolation } from "../src/isolation.ts";\nit("x", () => {});',
        "harness/test/comment.test.ts":
          'import { proveIsolation } from "../src/isolation.ts";\n// proveIsolation() is not called here\n/* proveIsolation() */\nit("x", () => { expect("proveIsolation").toBe("proveIsolation"); });',
      }),
    ),
  ).toEqual([]);
});

it("does not read an import statement inside a string as an import", () => {
  expect(
    testsReachingBinders(
      tree({
        ...base,
        "harness/test/a.test.ts":
          'const text = \'import { proveIsolation } from "../src/isolation.ts"; proveIsolation();\';\nit("x", () => { expect(text).toBeTruthy(); });',
      }),
    ),
  ).toEqual([]);
});

it("follows a helper a test imports, and keeps the shortest chain", () => {
  const files = {
    "harness/test/helper.ts":
      'import { proveIsolation } from "../src/isolation.ts";\nexport const ready = () => proveIsolation();',
    "harness/test/a.test.ts":
      'import { ready } from "./helper.ts";\nit("x", () => ready());',
  };
  expect(chain(files, "harness/test/a.test.ts")).toEqual([
    "harness/test/a.test.ts",
    "harness/test/helper.ts",
    "harness/src/isolation.ts#proveIsolation",
  ]);
});

it("names only test files, sorted", () => {
  expect(
    testsReachingBinders(
      tree({
        ...base,
        "harness/src/runner.ts":
          'import { proveIsolation } from "./isolation.ts";\nexport const run = () => proveIsolation();',
        "harness/test/b.test.ts":
          'import { run } from "../src/runner.ts";\nrun();',
        "harness/test/a.test.ts":
          'import { run } from "../src/runner.ts";\nrun();',
        "harness/test/other.test.ts": 'it("x", () => {});',
      }),
    ),
  ).toEqual(["harness/test/a.test.ts", "harness/test/b.test.ts"]);
});

it("writes the leased list relative to the harness, with each chain", () => {
  const text = renderLeased(
    new Map([
      [
        "harness/test/a.test.ts",
        ["harness/test/a.test.ts", "harness/src/isolation.ts#proveIsolation"],
      ],
    ]),
  );
  expect(JSON.parse(text)).toMatchObject({
    leased: {
      "test/a.test.ts": "test/a.test.ts -> src/isolation.ts#proveIsolation",
    },
  });
  expect(text.endsWith("}\n")).toBe(true);
});
