import { expect, it } from "@effect/vitest";
import { ClientFailure } from "../../src/failures.ts";
import {
  checkInstallInput,
  checkManagedLabel,
  checkPort,
  isManagedProgram,
  managedServerCutover,
  normalizedPath,
  realHomeDatabaseMessage,
  realHomeMessage,
  realHomeRefusal,
  refuseRealHome,
  refuseRealHomeDatabase,
  serverDestination,
} from "../../src/managed-server/index.ts";
import { memoryFiles } from "./memory-ports.ts";

// The managed server's guards (P2 36eba94c), from literal values.
const scratch = "/scratch/user-home";
const account = "/accounts/real";

const failure = async (run: () => unknown) => {
  try {
    await run();
  } catch (error) {
    if (error instanceof ClientFailure) return error;
    throw error;
  }
  throw new Error("no failure");
};

it("enables the managed server cutover flag (M8-6)", () => {
  expect(managedServerCutover).toBe(true);
});

it("says, in product words, why the real home folder is refused, and how it will change", () => {
  expect(realHomeMessage).toBe(
    "The managed server isn't installed into your own home folder yet. That comes with the switch to this app, and only you can decide when that happens.",
  );
  expect(realHomeMessage).not.toMatch(
    /M\d-\d|milestone|round|P[123] [0-9a-f]{8}/i,
  );
});

it("refuses the account's home before the switch, and nothing else", () => {
  expect(realHomeRefusal(account, account, false)).toBe(realHomeMessage);
  expect(realHomeRefusal(scratch, account, false)).toBeUndefined();
  expect(realHomeRefusal(account, account, true)).toBeUndefined();
  expect(realHomeRefusal(scratch, account, true)).toBeUndefined();
});

it("refuses a service whose HOME is the account's home pre-cutover, by real path", async () => {
  const same = memoryFiles({ [account]: "folder" });
  const refused = await failure(() =>
    refuseRealHome(
      {
        home: account,
        realHome: () => account,
        files: same.files,
      },
      false,
    ),
  );
  expect(refused.code).toBe("real_home_refused");
  expect(refused.exitCode).toBe(1);
  expect(refused.message).toBe(realHomeMessage);
  // Nothing was touched but the two real paths.
  expect(same.calls).toEqual([`realpath ${account}`, `realpath ${account}`]);
});

it("refuses a HOME that is a link to the account's home pre-cutover, and one written with dots and slashes", async () => {
  const linked = memoryFiles(
    { [account]: "folder", "/scratch/link": "link" },
    { links: { "/scratch/link": account } },
  );
  expect(
    (
      await failure(() =>
        refuseRealHome(
          {
            home: "/scratch/link",
            realHome: () => account,
            files: linked.files,
          },
          false,
        ),
      )
    ).code,
  ).toBe("real_home_refused");
  const dotted = memoryFiles({
    "/accounts/real/./": "folder",
    [account]: "folder",
  });
  expect(
    (
      await failure(() =>
        refuseRealHome(
          {
            home: "/accounts/real/./",
            realHome: () => account,
            files: dotted.files,
          },
          false,
        ),
      )
    ).code,
  ).toBe("real_home_refused");
});

it("falls back to the text of a path it cannot resolve pre-cutover, so a missing home is not a way past", async () => {
  const missing = memoryFiles({ [account]: "folder" });
  const refused = await failure(() =>
    refuseRealHome(
      {
        home: "/accounts//real/",
        realHome: () => account,
        files: missing.files,
      },
      false,
    ),
  );
  expect(refused.code).toBe("real_home_refused");
});

it("allows account HOME post-cutover", async () => {
  const accountFiles = memoryFiles({ [account]: "folder" });
  await expect(
    refuseRealHome({
      home: account,
      realHome: () => account,
      files: accountFiles.files,
    }),
  ).resolves.toBeUndefined();
});

it("lets a scratch HOME through", async () => {
  const scratchFiles = memoryFiles({
    [scratch]: "folder",
    [account]: "folder",
  });
  await expect(
    refuseRealHome({
      home: scratch,
      realHome: () => account,
      files: scratchFiles.files,
    }),
  ).resolves.toBeUndefined();
});

it("resolves dots, double slashes and parents by text", () => {
  expect(normalizedPath("/a/./b//c/../d/")).toBe("/a/b/d");
  expect(normalizedPath("/")).toBe("/");
  expect(normalizedPath("/../..")).toBe("/");
});

const accepted: readonly (readonly [string, number])[] = [
  ["/scratch/data/todo.db", 4311],
  ["/scratch/data/todo.db", 0],
  ["/scratch/data/todo.db", 65535],
  ["/scratch/user-home/.todo-clinic/todo.db", 4311],
];
it.each(accepted)(
  "accepts the database %s and the port %d",
  (database, port) => {
    expect(() => checkInstallInput({ database, port }, scratch)).not.toThrow();
  },
);

const refused: readonly (readonly [string, string, number, string])[] = [
  [
    "a relative database",
    "data/todo.db",
    4311,
    "Choose an absolute database path.",
  ],
  [
    "a database with a null character",
    "/scratch/da\0ta.db",
    4311,
    "Choose an absolute database path.",
  ],
  [
    "a negative port",
    "/scratch/data/todo.db",
    -1,
    "Choose a port from 0 to 65535, other than 4310 and 14310.",
  ],
  [
    "a port above 65535",
    "/scratch/data/todo.db",
    65536,
    "Choose a port from 0 to 65535, other than 4310 and 14310.",
  ],
  [
    "a fractional port",
    "/scratch/data/todo.db",
    4311.5,
    "Choose a port from 0 to 65535, other than 4310 and 14310.",
  ],
  [
    "a port that is not a number",
    "/scratch/data/todo.db",
    Number.NaN,
    "Choose a port from 0 to 65535, other than 4310 and 14310.",
  ],
  [
    "the first reserved port",
    "/scratch/data/todo.db",
    4310,
    "Choose a port from 0 to 65535, other than 4310 and 14310.",
  ],
  [
    "the second reserved port",
    "/scratch/data/todo.db",
    14310,
    "Choose a port from 0 to 65535, other than 4310 and 14310.",
  ],
  [
    "a database in the old app's folder",
    "/scratch/user-home/.todo-cli/todo.db",
    4311,
    "That database path is inside the old app's data folder. Choose another path.",
  ],
  [
    "a database that reaches the old app's folder through dots",
    "/scratch/user-home/.todo/../.todo-cli/x.db",
    4311,
    "That database path is inside the old app's data folder. Choose another path.",
  ],
];
it.each(refused)(
  "refuses %s as a bad argument",
  async (_name, database, port, message) => {
    const error = await failure(() =>
      checkInstallInput({ database, port }, scratch),
    );
    expect(error.code).toBe("invalid_args");
    expect(error.exitCode).toBe(2);
    expect(error.message).toBe(message);
  },
);

it("checks a port alone the same way", async () => {
  expect(() => checkPort(4311)).not.toThrow();
  expect((await failure(() => checkPort(14310))).code).toBe("invalid_args");
});

it("keeps the server's two files in one folder of the rewrite's own home", () => {
  expect(serverDestination("/scratch/user-home/")).toEqual({
    directory: "/scratch/user-home/.todo/server",
    program: "/scratch/user-home/.todo/server/todo-server",
    sidecar: "/scratch/user-home/.todo/server/libtodo-sqlite3.dylib",
  });
});

it("knows the managed program by its path alone", () => {
  expect(
    isManagedProgram("/scratch/user-home/.todo/server/todo-server", scratch),
  ).toBe(true);
  expect(
    isManagedProgram(
      "/scratch/user-home/.todo/server/../server/todo-server",
      scratch,
    ),
  ).toBe(true);
  expect(
    isManagedProgram("/scratch/user-home/.todo/server/other", scratch),
  ).toBe(false);
  expect(
    isManagedProgram("/accounts/real/.todo/server/todo-server", scratch),
  ).toBe(false);
});

it("refuses real-home Todo, Todo-cli, and Application Support/Todo database paths pre-cutover", async () => {
  const files = memoryFiles(
    {
      [account]: "folder",
      "/scratch/real-alias": "link",
      "/scratch/data": "folder",
    },
    { links: { "/scratch/real-alias": account } },
  ).files;
  for (const database of [
    `${account}/.todo/todo.db`,
    `${account}/.todo-cli/todo.db`,
    `${account}/Library/Application Support/Todo/todo.db`,
    "/scratch/real-alias/.todo/sub/todo.db",
  ]) {
    const err = await failure(() =>
      refuseRealHomeDatabase(
        database,
        { realHome: () => account, files },
        false,
      ),
    );
    expect(err.code, database).toBe("real_home_refused");
    expect(err.message, database).toBe(realHomeDatabaseMessage);
  }
  await expect(
    refuseRealHomeDatabase(
      "/scratch/data/todo.db",
      { realHome: () => account, files },
      false,
    ),
  ).resolves.toBeUndefined();
});

it("allows real-home .todo database paths post-cutover while still refusing .todo-cli and Application Support/Todo (including symlinks)", async () => {
  const files = memoryFiles(
    {
      [account]: "folder",
      "/scratch/real-alias": "link",
      "/scratch/data": "folder",
    },
    { links: { "/scratch/real-alias": account } },
  ).files;
  for (const allowedDb of [
    `${account}/.todo/todo.db`,
    "/scratch/real-alias/.todo/sub/todo.db",
    "/scratch/data/todo.db",
  ]) {
    await expect(
      refuseRealHomeDatabase(allowedDb, { realHome: () => account, files }),
    ).resolves.toBeUndefined();
  }
  for (const legacyDb of [
    `${account}/.todo-cli/todo.db`,
    `${account}/Library/Application Support/Todo/todo.db`,
    "/scratch/real-alias/.todo-cli/sub/todo.db",
    "/scratch/real-alias/Library/Application Support/Todo/todo.db",
  ]) {
    const err = await failure(() =>
      refuseRealHomeDatabase(legacyDb, { realHome: () => account, files }),
    );
    expect(err.code, legacyDb).toBe("real_home_refused");
    expect(err.message, legacyDb).toBe(realHomeDatabaseMessage);
  }
});

it("refuses any LaunchAgent label that is not ours", async () => {
  expect(() => checkManagedLabel("com.todo.server")).not.toThrow();
  expect(() => checkManagedLabel("com.todo.server.dev-1")).not.toThrow();
  const err = await failure(() => checkManagedLabel("com.todo-cli.server"));
  expect(err.code).toBe("managed_server_refused");
  expect(err.message).toContain("not ours");
});
