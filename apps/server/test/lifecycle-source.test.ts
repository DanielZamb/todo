import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "@effect/vitest";

// launchctl is found by name on PATH and nowhere else, so a test can put a fake
// first on PATH and a caller who controls PATH already runs code as the user.
// This rule is why a test with a fake can never reach the real one.
const source = join(import.meta.dirname, "..", "src");

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(directory, entry.name))
      : entry.name.endsWith(".ts")
        ? [join(directory, entry.name)]
        : [],
  );
}

describe("how the server reaches launchctl", () => {
  it("never names an absolute launchctl path, and spawns it in one place", () => {
    const named: string[] = [];
    const spawned: string[] = [];
    for (const file of files(source)) {
      const text = readFileSync(file, "utf8");
      // A string that is a path and names launchctl: "/bin/launchctl" and kin.
      if (/["'`]\/[^"'`\s]*launchctl[^"'`]*["'`]/u.test(text)) named.push(file);
      if (/spawn(?:Sync)?\(\s*\[?\s*["'`]launchctl["'`]/u.test(text))
        spawned.push(relative(source, file).replaceAll("\\", "/"));
    }
    expect(named).toEqual([]);
    expect(spawned).toEqual(["lifecycle/launchctl.ts"]);
  });

  it("lets main.ts alone import the real launchctl; everything else, tests included, takes a runner it is given", () => {
    // The real launchctl is the value `launchctl` of lifecycle/launchctl.ts. A
    // type import of its runner type (or `checked`, a helper) does not reach it.
    const importers: string[] = [];
    const root = join(import.meta.dirname, "..");
    for (const file of [...files(source), ...files(join(root, "test"))]) {
      const text = readFileSync(file, "utf8");
      const imports = text.matchAll(
        /import\s+(type\s+)?([^;]*?)\s+from\s+["'][^"']*\/launchctl\.ts["']/gu,
      );
      for (const [, typeOnly, clause = ""] of imports) {
        const names = clause
          .replace(/[{}]/gu, "")
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean);
        // The value `launchctl` reaches the real runner, and so does a
        // namespace import; `type Launchctl` and the `checked` helper do not.
        const reaches = names.some(
          (name) => name === "launchctl" || name.startsWith("* as "),
        );
        if (typeOnly === undefined && reaches)
          importers.push(relative(root, file).replaceAll("\\", "/"));
      }
    }
    expect(importers).toEqual(["src/main.ts"]);
  });

  it("asks the plist tool by its own absolute path, only to read a file", () => {
    const text = readFileSync(
      join(source, "lifecycle", "configuration.ts"),
      "utf8",
    );
    expect(text).toContain('"/usr/bin/plutil", ["-convert", "json", "-o", "-"');
  });
});
