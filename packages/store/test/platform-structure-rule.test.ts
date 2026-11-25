import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  domainRuntimePurityViolations,
  grabBagFilenameViolations,
  queryReadOnlyViolations,
  sqliteBoundaryViolations,
} from "../../../scripts/platform-structure-rule.ts";

const repository = join(import.meta.dirname, "..", "..", "..");

function walkSrcFiles(rootDir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(repository, rootDir))) {
    const rel = `${rootDir}/${name}`;
    const full = join(repository, rel);
    if (statSync(full).isDirectory()) {
      out.push(...walkSrcFiles(rel));
    } else if (/\.(?:ts|tsx|mts|cts|js|mjs)$/u.test(name)) {
      out.push(rel);
    }
  }
  return out;
}

function readWorkspaceSources() {
  const dirs = [
    "packages/domain/src",
    "packages/store/src",
    "packages/contract/src",
    "packages/sync/src",
    "packages/profiler/src",
    "packages/client-core/src",
    "apps/server/src",
    "apps/cli/src",
    "apps/electron/src",
  ];
  return dirs.flatMap((dir) =>
    walkSrcFiles(dir).map((path) => ({
      path,
      text: readFileSync(join(repository, path), "utf8"),
    })),
  );
}

it("passes all four structure rules across the real workspace source trees", () => {
  const files = readWorkspaceSources();
  expect(
    files.filter((f) => f.path.startsWith("packages/store/src/queries/"))
      .length,
  ).toBeGreaterThan(10);
  expect(
    files.filter((f) => f.path.startsWith("packages/domain/src/")).length,
  ).toBeGreaterThan(70);

  expect(sqliteBoundaryViolations(files)).toEqual([]);
  expect(grabBagFilenameViolations(files)).toEqual([]);
  expect(queryReadOnlyViolations(files)).toEqual([]);
  expect(domainRuntimePurityViolations(files)).toEqual([]);
});

it("enforces sqliteBoundaryViolations by separating bun:sqlite from @todo/store", () => {
  const violations = sqliteBoundaryViolations([
    { path: "apps/server/src/http/tasks.ts", text: `import "bun:sqlite";` },
    {
      path: "packages/sync/src/patch/build.ts",
      text: `import { Database } from "bun:sqlite";`,
    },
    {
      path: "packages/sync/src/patch/advance.ts",
      text: `import { append } from "@todo/store";`,
    },
    {
      path: "packages/profiler/src/span.ts",
      text: `const db = await import("bun:sqlite");`,
    },
    {
      path: "apps/cli/src/main.ts",
      text: `import type { Store } from "@todo/store";`,
    },
    {
      path: "packages/domain/src/index.ts",
      text: `export * from "@todo/store/subpath";`,
    },
  ]);
  expect(violations).toEqual([
    "apps/server/src/http/tasks.ts imports bun:sqlite",
    "packages/sync/src/patch/build.ts imports bun:sqlite",
    "packages/sync/src/patch/advance.ts imports @todo/store",
    "packages/profiler/src/span.ts imports bun:sqlite",
    "apps/cli/src/main.ts imports @todo/store",
    "packages/domain/src/index.ts imports @todo/store/subpath",
  ]);

  expect(
    sqliteBoundaryViolations([
      {
        path: "packages/store/src/sqlite/connections.ts",
        text: `import { Database } from "bun:sqlite";`,
      },
      {
        path: "packages/profiler/src/recorder/read.ts",
        text: `import type { Database } from "bun:sqlite";`,
      },
      {
        path: "apps/server/src/http/router.ts",
        text: `import type { Authority, Store } from "@todo/store";`,
      },
      {
        path: "packages/sync/test/consumers/sqlite.ts",
        text: `import { openStore } from "@todo/store";`,
      },
      {
        path: "apps/server/src/http/comments.ts",
        text: `// import { Database } from "bun:sqlite";\n/* import "@todo/store"; */`,
      },
    ]),
  ).toEqual([]);
});

it("forbids grab-bag filenames under packages/*/src and apps/*/src only", () => {
  expect(
    grabBagFilenameViolations([
      { path: "packages/domain/src/helpers.ts", text: "" },
      { path: "packages/store/src/queries/utils.ts", text: "" },
      { path: "apps/server/src/http/helper.ts", text: "" },
      { path: "apps/electron/src/util.tsx", text: "" },
      { path: "packages/sync/src/misc.ts", text: "" },
      { path: "packages/contract/src/common.mjs", text: "" },
    ]),
  ).toEqual([
    "packages/domain/src/helpers.ts uses a grab-bag filename",
    "packages/store/src/queries/utils.ts uses a grab-bag filename",
    "apps/server/src/http/helper.ts uses a grab-bag filename",
    "apps/electron/src/util.tsx uses a grab-bag filename",
    "packages/sync/src/misc.ts uses a grab-bag filename",
    "packages/contract/src/common.mjs uses a grab-bag filename",
  ]);

  expect(
    grabBagFilenameViolations([
      { path: "scripts/package-release-lib.ts", text: "" },
      { path: "packages/store/test/helpers.ts", text: "" },
      {
        path: "packages/store/src/queries/profile-snapshot-cache.ts",
        text: "",
      },
    ]),
  ).toEqual([]);
});

it("keeps packages/store/src/queries read-only", () => {
  const violations = queryReadOnlyViolations([
    {
      path: "packages/store/src/queries/bad-sqlite.ts",
      text: `import { Database } from "bun:sqlite";`,
    },
    {
      path: "packages/store/src/queries/bad-append.ts",
      text: `import { append } from "../append/append.ts";`,
    },
    {
      path: "packages/store/src/queries/bad-store.ts",
      text: `import { withWriter } from "../sqlite/store.ts";`,
    },
    {
      path: "packages/store/src/queries/bad-lease.ts",
      text: `import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";\nexport function x(w: WriteLease) { return w; }`,
    },
    {
      path: "packages/store/src/queries/bad-sql.ts",
      text: [
        `db.run("INSERT INTO op_log(actor) VALUES ('x')");`,
        `db.run("UPDATE tasks SET payload = '{}' WHERE id = '1'");`,
        `db.run("DELETE FROM tasks WHERE id = '1'");`,
        `db.run("CREATE TABLE shadow (x INT)");`,
        `db.run("VACUUM");`,
      ].join("\n"),
    },
  ]);
  expect(violations).toEqual([
    "packages/store/src/queries/bad-sqlite.ts imports write-boundary module bun:sqlite",
    "packages/store/src/queries/bad-append.ts imports write-boundary module ../append/append.ts",
    "packages/store/src/queries/bad-store.ts imports write-boundary module ../sqlite/store.ts",
    "packages/store/src/queries/bad-store.ts:1 references write grant withWriter",
    "packages/store/src/queries/bad-lease.ts:1 references write grant WriteLease",
    "packages/store/src/queries/bad-lease.ts:2 references write grant WriteLease",
    "packages/store/src/queries/bad-sql.ts:1 contains SQL write statement INSERT INTO",
    "packages/store/src/queries/bad-sql.ts:2 contains SQL write statement UPDATE tasks SET",
    "packages/store/src/queries/bad-sql.ts:3 contains SQL write statement DELETE FROM",
    "packages/store/src/queries/bad-sql.ts:4 contains SQL write statement CREATE TABLE",
    "packages/store/src/queries/bad-sql.ts:5 contains SQL write statement VACUUM",
  ]);

  expect(
    queryReadOnlyViolations([
      {
        path: "packages/store/src/queries/catalog.ts",
        text: `// INSERT INTO tasks VALUES (1)\ncreateHash("sha256").update("x");\nmap.delete("k");\nconst rows = reader.all("SELECT id FROM tasks");`,
      },
      {
        path: "packages/store/src/append/append.ts",
        text: `import { withWriter } from "../sqlite/store.ts";`,
      },
    ]),
  ).toEqual([]);
});

it("keeps packages/domain/src free of runtime globals and wall-clock/random calls", () => {
  const violations = domainRuntimePurityViolations([
    {
      path: "packages/domain/src/bad.ts",
      text: [
        `const h = Bun.password.hashSync("x");`,
        `const e = process.env.NODE_ENV;`,
        `const n = Date.now();`,
        `const d = new Date();`,
        `const r = Math.random();`,
        `const f = fetch("http://localhost");`,
      ].join("\n"),
    },
  ]);
  expect(violations).toEqual([
    "packages/domain/src/bad.ts:1 uses Bun runtime global",
    "packages/domain/src/bad.ts:2 uses process global",
    "packages/domain/src/bad.ts:3 uses Date.now()",
    "packages/domain/src/bad.ts:4 uses new Date()",
    "packages/domain/src/bad.ts:5 uses Math.random()",
    "packages/domain/src/bad.ts:6 uses fetch()",
  ]);

  expect(
    domainRuntimePurityViolations([
      {
        path: "packages/domain/src/good.ts",
        text: `// Date.now() and Bun.password never run here\nexport const fromMs = (ms: number) => new Date(ms).toISOString();`,
      },
      {
        path: "packages/store/src/open.ts",
        text: `const now = () => Date.now();`,
      },
    ]),
  ).toEqual([]);
});
