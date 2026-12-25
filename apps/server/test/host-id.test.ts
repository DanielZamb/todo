import {
  lstatSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { canLinkFiles, isPrivate } from "../../../scripts/test-files.ts";
import { loadHostId } from "../src/host-id.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function database() {
  const scratch = createScratchDirectory("m10-host-id-");
  cleanups.push(scratch.remove);
  return join(scratch.path, "todo.db");
}

it("names a database once, in a private file beside it", () => {
  const first = database();
  const id = loadHostId(first);
  expect(id).toMatch(/^[0-9a-f-]{36}$/u);
  expect(loadHostId(first)).toBe(id);
  expect(loadHostId(database())).not.toBe(id);
  const path = `${first}.host-id`;
  expect(isPrivate(path)).toBe(true);
  expect(readFileSync(path, "utf8")).toBe(`${id}\n`);
  expect(readdirSync(join(first, "..")).length).toBe(1);
});

it.each(["", "short", `${"x".repeat(65)}\n`, "two words here\n"])(
  "replaces a file that holds no name: %j",
  (content) => {
    const path = database();
    writeFileSync(`${path}.host-id`, content, { mode: 0o600 });
    const id = loadHostId(path);
    expect(id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(loadHostId(path)).toBe(id);
  },
);

it.skipIf(!canLinkFiles)("replaces a link and leaves its target alone", () => {
  const path = database();
  const target = join(path, "..", "elsewhere");
  writeFileSync(target, "someone-elses-file\n");
  symlinkSync(target, `${path}.host-id`);
  const id = loadHostId(path);
  expect(id).not.toBe("someone-elses-file");
  expect(readFileSync(target, "utf8")).toBe("someone-elses-file\n");
  expect(lstatSync(`${path}.host-id`).isFile()).toBe(true);
});
