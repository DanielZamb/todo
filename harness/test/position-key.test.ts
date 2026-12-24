import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import {
  isPositionKey,
  notPositionKeys,
  positionKeys,
  seqKeys,
} from "../src/position-key.ts";

// P1 79f92716, D0c. A key that names an Operation-log position is one of a CLOSED list. `seqSegment` (any key with a `seq` segment) made `seq_delta`, the difference of two
// positions, a position: a delta of 0 or more was ranked against the true ones and equalled one. So a key that looks like a position (a `seq` segment, a `_position` suffix or
// `position`) must be named in `positionKeys` (it is one) or in `notPositionKeys` (it is not, and why); a new one fails the guard below until someone decides.

const looksLikeAPosition = (key: string) =>
  /(?:^|_)seq(?:_|$)/u.test(key) ||
  key === "position" ||
  key.endsWith("_position") ||
  key === "known_generation" ||
  key === "lastEventId";
const decided = (key: string) =>
  positionKeys.has(key) || notPositionKeys.has(key);
/** Every key of `candidates` that looks like a position and is on neither list. */
const undecided = (candidates: Iterable<string>) =>
  [...new Set(candidates)].filter(
    (key) => looksLikeAPosition(key) && !decided(key),
  );

const root = fileURLToPath(new URL("../", import.meta.url));
const walkFiles = (dir: string, ext: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory()
      ? walkFiles(path, ext)
      : path.endsWith(ext)
        ? [path]
        : [];
  });
/** Every key and every pointer segment of a Scenario file, and the identifier-like strings of its literals. */
function keysOf(node: unknown, found: Set<string>) {
  if (Array.isArray(node)) for (const each of node) keysOf(each, found);
  else if (node !== null && typeof node === "object")
    for (const [key, each] of Object.entries(node)) {
      found.add(key);
      if (key === "path" && typeof each === "string")
        for (const part of each.split("/"))
          found.add(part.replaceAll("~1", "/").replaceAll("~0", "~"));
      keysOf(each, found);
    }
}

it("names the position keys as a closed list, and `seq_delta` as the one decided not to be a position", () => {
  expect([...positionKeys].sort()).toEqual([
    "known_generation",
    "known_seq",
    "lastEventId",
    "operation_position",
    "original_seq",
    "position",
    "seq",
    "seq_after",
    "seq_before",
  ]);
  expect([...seqKeys].sort()).toEqual([
    "known_seq",
    "original_seq",
    "seq",
    "seq_after",
    "seq_before",
  ]);
  expect([...notPositionKeys.keys()]).toEqual(["seq_delta"]);
  for (const key of notPositionKeys.keys())
    expect(positionKeys.has(key)).toBe(false);
  for (const key of positionKeys) expect(isPositionKey(key), key).toBe(true);
});

it("takes `seq_delta` and every other key for what it is named, and no key for what it contains", () => {
  expect(isPositionKey("seq_delta")).toBe(false);
  for (const key of [
    "x_seq_y",
    "seq_x",
    "x_seq",
    "sequence",
    "seqs",
    "positions",
    "known_position",
    "version",
    "",
  ])
    expect(isPositionKey(key), key).toBe(false);
});

it("lists the keys that look like a position and are on neither list, and says none for a decided one", () => {
  expect(
    undecided(["seq", "seq_delta", "operation_position", "title"]),
  ).toEqual([]);
  expect(undecided(["x_seq_y", "seq_x", "snapshot_position", "seq"])).toEqual([
    "x_seq_y",
    "seq_x",
    "snapshot_position",
  ]);
});

it("finds no key in any Scenario file or source string that looks like a position and is not decided", () => {
  const found = new Set<string>();
  for (const file of walkFiles(join(root, "scenarios"), ".json"))
    keysOf(JSON.parse(readFileSync(file, "utf8")), found);
  expect(found.size).toBeGreaterThan(200);
  expect(undecided(found), "a Scenario names it").toEqual([]);
  // The identifier-like strings of the harness's own source: a classifier or a rule that names a key.
  const source = new Set<string>();
  for (const dir of ["src", "ledger"])
    for (const file of walkFiles(join(root, dir), ".ts"))
      for (const [, text] of readFileSync(file, "utf8").matchAll(
        /["'`]([A-Za-z][A-Za-z0-9_]*)["'`]/gu,
      ))
        if (text !== undefined) source.add(text);
  expect(source.size).toBeGreaterThan(200);
  expect(undecided(source), "a source file names it").toEqual([]);
  // The census itself: the keys with a position look that the Scenarios show are all decided, and `seq_delta` is among them (it is the one that is not a position).
  const shown = [...found].filter(looksLikeAPosition).sort();
  expect(shown).toContain("seq_delta");
  expect(shown).toContain("seq");
  for (const key of shown) expect(decided(key), key).toBe(true);
});
