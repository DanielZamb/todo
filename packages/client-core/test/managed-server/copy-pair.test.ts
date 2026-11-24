import { expect, it } from "@effect/vitest";
import { ClientFailure } from "../../src/failures.ts";
import { copyServerPair } from "../../src/managed-server/index.ts";
import { counter, memoryFiles } from "./memory-ports.ts";

// The bundled server and its sidecar into the managed folder (P2 36eba94c).
const bundle = "/bundle/Server";
const home = "/scratch/user-home";
const folder = "/scratch/user-home/.todo/server";
const bundled = {
  [`${bundle}/todo-server`]: "file",
  [`${bundle}/libtodo-sqlite3.dylib`]: "file",
  [home]: "folder",
} as const;

const copy = (setup: ReturnType<typeof memoryFiles>) =>
  copyServerPair({
    home: `${home}/`,
    bundled: `${bundle}/todo-server`,
    files: setup.files,
    unique: counter(),
  });

const failure = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    if (error instanceof ClientFailure) return error;
    throw error;
  }
  throw new Error("no failure");
};

const looked = [
  `lstat ${bundle}/libtodo-sqlite3.dylib`,
  `lstat ${bundle}/todo-server`,
  "lstat /scratch/user-home/.todo",
  `lstat ${folder}`,
  `lstat ${folder}/libtodo-sqlite3.dylib`,
  `lstat ${folder}/todo-server`,
];

it("writes the sidecar, then the program, each to a temporary name renamed into place", async () => {
  const setup = memoryFiles({ ...bundled });
  expect(await copy(setup)).toEqual({
    directory: folder,
    program: `${folder}/todo-server`,
    sidecar: `${folder}/libtodo-sqlite3.dylib`,
  });
  expect(setup.calls).toEqual([
    ...looked,
    `mkdir ${folder} 0700`,
    `copy ${bundle}/libtodo-sqlite3.dylib ${folder}/libtodo-sqlite3.dylib.u1.tmp 0644`,
    `rename ${folder}/libtodo-sqlite3.dylib.u1.tmp ${folder}/libtodo-sqlite3.dylib`,
    `copy ${bundle}/todo-server ${folder}/todo-server.u2.tmp 0755`,
    `rename ${folder}/todo-server.u2.tmp ${folder}/todo-server`,
  ]);
  expect(
    [...setup.entries.keys()].filter((path) => path.endsWith(".tmp")),
  ).toEqual([]);
});

it("replaces an earlier pair by renaming over it", async () => {
  const setup = memoryFiles({
    ...bundled,
    [`${folder}/todo-server`]: "file",
    [`${folder}/libtodo-sqlite3.dylib`]: "file",
  });
  await copy(setup);
  expect(setup.calls.filter((call) => call.startsWith("rename"))).toEqual([
    `rename ${folder}/libtodo-sqlite3.dylib.u1.tmp ${folder}/libtodo-sqlite3.dylib`,
    `rename ${folder}/todo-server.u2.tmp ${folder}/todo-server`,
  ]);
});

it("refuses a bundle with no sidecar beside the program, before anything is written", async () => {
  const setup = memoryFiles({
    [`${bundle}/todo-server`]: "file",
    [home]: "folder",
  });
  const error = await failure(() => copy(setup));
  expect(error.code).toBe("managed_server_refused");
  expect(error.message).toBe(
    "Refusing to install: libtodo-sqlite3.dylib must be a file beside the bundled server.",
  );
  expect(setup.calls).toEqual([`lstat ${bundle}/libtodo-sqlite3.dylib`]);
});

it("refuses a sidecar or a program in the bundle that is a link, or no file", async () => {
  const linkedSidecar = memoryFiles({
    ...bundled,
    [`${bundle}/libtodo-sqlite3.dylib`]: "link",
  });
  expect((await failure(() => copy(linkedSidecar))).code).toBe(
    "managed_server_refused",
  );
  const noProgram = memoryFiles({
    [`${bundle}/libtodo-sqlite3.dylib`]: "file",
    [home]: "folder",
  });
  const error = await failure(() => copy(noProgram));
  expect(error.message).toBe(
    "Refusing to install: the bundled server is not a file.",
  );
  expect(noProgram.calls.some((call) => call.startsWith("mkdir"))).toBe(false);
});

it.each([
  ["the rewrite's home folder", "/scratch/user-home/.todo"],
  ["the managed folder", folder],
  ["the sidecar already there", `${folder}/libtodo-sqlite3.dylib`],
  ["the program already there", `${folder}/todo-server`],
])("refuses to copy through a link at %s", async (_name, path) => {
  const setup = memoryFiles({ ...bundled, [path]: "link" });
  const error = await failure(() => copy(setup));
  expect(error.code).toBe("managed_server_refused");
  expect(error.message).toBe(
    "Refusing to replace a server executable through a symbolic link.",
  );
  expect(
    setup.calls.some(
      (call) => call.startsWith("mkdir") || call.startsWith("copy"),
    ),
  ).toBe(false);
});

it("removes the temporary file and says what failed when a copy fails", async () => {
  const setup = memoryFiles({ ...bundled }, { fail: { copy: "todo-server" } });
  const error = await failure(() => copy(setup));
  expect(error.code).toBe("managed_server_failed");
  expect(error.message).toBe("Could not copy the server: no space left");
  expect(setup.calls.at(-1)).toBe(`remove ${folder}/todo-server.u2.tmp`);
  // The sidecar was already in place; the program is untouched.
  expect(setup.entries.get(`${folder}/libtodo-sqlite3.dylib`)).toBe("file");
  expect(setup.entries.has(`${folder}/todo-server`)).toBe(false);
});

it("removes the temporary file when a rename fails", async () => {
  const setup = memoryFiles(
    { ...bundled },
    { fail: { rename: "libtodo-sqlite3.dylib" } },
  );
  const error = await failure(() => copy(setup));
  expect(error.code).toBe("managed_server_failed");
  expect(error.message).toBe("Could not copy the server: cross-device link");
  expect(setup.calls.at(-1)).toBe(
    `remove ${folder}/libtodo-sqlite3.dylib.u1.tmp`,
  );
});

it("says the folder could not be made", async () => {
  const setup = memoryFiles(
    { ...bundled },
    { fail: { mkdir: "permission denied" } },
  );
  const error = await failure(() => copy(setup));
  expect(error.code).toBe("managed_server_failed");
  expect(error.message).toBe(
    "Could not create the server folder: permission denied",
  );
  expect(setup.calls.some((call) => call.startsWith("copy"))).toBe(false);
});
