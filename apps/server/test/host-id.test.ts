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

it.each([
  "",
  "short",
  `${"x".repeat(65)}\n`,
  "two words here\n",
  "aaaaaaaa",
  "not-a-uuid",
  "00000000-0000-0000-0000-000000000000",
  "ffffffff-ffff-ffff-ffff-ffffffffffff",
  // The UUID of a moment and a network card, which is not random.
  "c232ab00-9414-11ec-b3c8-9f6bdeced846",
  "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b-extra",
  "0b0f4b7e3c1d4e5f8a6b7c8d9e0f1a2b",
])("replaces a file that holds no random UUID: %j", (content) => {
  const path = database();
  writeFileSync(`${path}.host-id`, content, { mode: 0o600 });
  const id = loadHostId(path);
  expect(id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
  );
  expect(id).not.toBe(content);
  expect(readFileSync(`${path}.host-id`, "utf8")).toBe(`${id}\n`);
  expect(loadHostId(path)).toBe(id);
});

it("keeps a random UUID that is there already", () => {
  const path = database();
  const id = "0b0f4b7e-3c1d-4e5f-8a6b-7c8d9e0f1a2b";
  writeFileSync(`${path}.host-id`, `${id}\n`, { mode: 0o600 });
  expect(loadHostId(path)).toBe(id);
  expect(readFileSync(`${path}.host-id`, "utf8")).toBe(`${id}\n`);
});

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
