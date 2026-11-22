import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";

// P2 026f04a4: the second measure against Bun's auto-install (STANDING-ORDERS section 6). Bun reads bunfig.toml from the working
// directory only, so this covers a run that starts at the repository root; the guard (guard-bun.test.ts) covers the rest.
const root = fileURLToPath(new URL("../..", import.meta.url)).replace(
  /\/+$/,
  "",
);

// The second measure: Bun reads this file from the working directory, so it covers a run that starts at the repository root.
const bunfig = (): Record<string, Record<string, string>> => {
  const tables: Record<string, Record<string, string>> = {};
  let table = "";
  for (const raw of readFileSync(`${root}/bunfig.toml`, "utf8").split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const header = /^\[([A-Za-z0-9_.]+)\]$/.exec(line);
    if (header) {
      table = header[1] ?? "";
      tables[table] = {};
      continue;
    }
    const pair = /^([A-Za-z0-9_.-]+)\s*=\s*"([^"]*)"$/.exec(line);
    const current = tables[table];
    if (pair && current) current[pair[1] ?? ""] = pair[2] ?? "";
  }
  return tables;
};

it("keeps auto-install disabled in the repository's bunfig.toml", () => {
  expect(bunfig().install?.auto).toBe("disable");
});

it("reads a bunfig the way Bun does: the setting must sit in [install]", () => {
  // The reader above is checked on the file the repository has: the only table is [install], and it has one key.
  expect(Object.keys(bunfig())).toEqual(["install"]);
  expect(Object.keys(bunfig().install ?? {})).toEqual(["auto"]);
});
