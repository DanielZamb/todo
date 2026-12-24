import { join, sep } from "node:path";
import { expect, it } from "vitest";
import {
  isInside,
  isPlainPath,
  namesTodoFolder,
  slashed,
} from "../src/paths.ts";

const windows = sep === "\\";
const root = windows ? "C:\\work\\run" : "/work/run";

it("takes a path of the session's root in either spelling, and nothing outside it", () => {
  expect(isInside(root, join(root, "a.txt"))).toBe(true);
  expect(isInside(root, `${root}/a.txt`)).toBe(true);
  for (const path of [
    root,
    `${root}x/a.txt`,
    `${root}/../a.txt`,
    `${root}/b/../a.txt`,
    "a.txt",
  ])
    expect(isInside(root, path), path).toBe(false);
  expect(isPlainPath(`${root}/./a.txt`)).toBe(false);
  expect(slashed(join("a", "b"))).toBe("a/b");
});

it("finds the Owner's Todo folders anywhere in a path", () => {
  const folder = ".todo";
  for (const name of [folder, `${folder}-cli`, `${folder}-cli-dev`])
    expect(namesTodoFolder(join(root, name, "todo.db")), name).toBe(true);
  for (const name of ["todo", ".todos", `${folder}ist`])
    expect(namesTodoFolder(join(root, name, "todo.db")), name).toBe(false);
  if (windows)
    for (const name of [folder.toUpperCase(), `${folder}.`])
      expect(namesTodoFolder(`${root}\\${name}\\todo.db`), name).toBe(true);
});
