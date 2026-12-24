import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_FEED_READER_FIXTURE;

it.skipIf(!binary)("reads authorized feeds through the packaged Store", () => {
  if (!binary) throw new Error("Expected compiled feed fixture");
  const scratch = createScratchDirectory("m33-");
  try {
    const result = spawnSync(binary, [scratch.path], {
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: scratch.path,
        USERPROFILE: scratch.path,
        TMPDIR: scratch.path,
      },
      timeout: 50_000,
    });
    expect(result.signal).toBeNull();
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const cases = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(cases).toContainEqual({
      case: "shared",
      scoped: [5, 7],
      scanned: 10,
      pages: [138, 139],
    });
    expect(cases).toContainEqual(
      expect.objectContaining({
        case: "wait",
        delivered: [3],
        resumed: [],
        backlog: 0,
        oldestReadLease: null,
      }),
    );
    expect(cases).toContainEqual({ case: "idle", rounds: 21 });
    expect(cases).toContainEqual({
      case: "barriers",
      restore: 6,
      later: 7,
      generations: [1, 2, 3, 4, 5],
      terminal: [11, 12],
    });
    expect(cases).toContainEqual({
      case: "invalid",
      message: "Invalid committed feed record",
    });
  } finally {
    scratch.remove();
  }
});
