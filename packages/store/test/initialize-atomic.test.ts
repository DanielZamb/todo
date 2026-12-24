import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  type Store,
} from "../src/index.ts";

// cb47cbfa (M8-4-PLAT-02): Owner setup and the first Profile are one transaction.

vi.mock("../src/sqlite/engine.ts", () => ({
  engineSidecarName: "libtodo-sqlite3.dylib",
  loadPackagedEngine: () => ({ version: "3.54.1", sourceId: "test" }),
}));

const passphrase = "one transaction passphrase";

async function withStore(use: (store: Store) => Promise<void>) {
  const scratch = createScratchDirectory("initialize-atomic-");
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(
          openStore({
            path: join(scratch.path, "todo.db"),
            walByteLimit: 8 * 1024 * 1024,
          }),
          (store) => Effect.promise(() => use(store)),
        ),
      ),
    );
  } finally {
    scratch.remove();
  }
}

const rows = (store: Store) =>
  store.readCut((lease) => ({
    owners: lease.all("SELECT 1 FROM owner").length,
    profiles: lease.all("SELECT name FROM profiles ORDER BY name"),
    events: lease.all("SELECT seq FROM op_log").length,
  })).value;

it("leaves no Owner behind a refused Profile name, so the corrected name works with the same passphrase", () =>
  withStore(async (store) => {
    const before = rows(store);
    for (const [profile, reason] of [
      ["", "empty"],
      ["N".repeat(201), "too_long"],
    ] as const)
      expect(
        await initializeOwnerAndProfile(store, { profile, passphrase }),
      ).toEqual({ kind: "refused", code: "invalid_profile", reason });
    expect(rows(store)).toEqual(before);
    expect(before.owners).toBe(0);

    const retried = await initializeOwnerAndProfile(store, {
      profile: "work",
      passphrase,
    });
    expect(retried.kind).toBe("initialized");
    expect(rows(store)).toMatchObject({
      owners: 1,
      profiles: [{ name: "work" }],
    });
    expect((await createAuthority(store).signIn(passphrase)).kind).toBe(
      "issued",
    );
  }));

it("adds no Profile when the Owner already exists, whatever the name", () =>
  withStore(async (store) => {
    await initializeOwnerAndProfile(store, { profile: "work", passphrase });
    for (const profile of ["home", ""])
      expect(
        await initializeOwnerAndProfile(store, { profile, passphrase }),
      ).toEqual({ kind: "refused", code: "owner_exists" });
    expect(rows(store).profiles).toEqual([{ name: "work" }]);
  }));

it("sets up one Owner and one Profile when two setups race", () =>
  withStore(async (store) => {
    const results = await Promise.all(
      ["work", "home"].map((profile) =>
        initializeOwnerAndProfile(store, { profile, passphrase }),
      ),
    );
    expect(results.map(({ kind }) => kind).sort()).toEqual([
      "initialized",
      "refused",
    ]);
    expect(rows(store)).toMatchObject({ owners: 1 });
    expect(rows(store).profiles).toHaveLength(1);
  }));
