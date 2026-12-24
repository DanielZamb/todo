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

// c0fb11a1: the Owner reads who was refused, without opening the database file.

vi.mock("../src/sqlite/engine.ts", () => ({
  engineSidecarName: "libtodo-sqlite3.dylib",
  loadPackagedEngine: () => ({ version: "3.54.1", sourceId: "test" }),
}));

const passphrase = "who tried to reach this";

async function withStore(use: (store: Store) => Promise<void>) {
  const scratch = createScratchDirectory("auth-rejections-");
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

it("pages the refused attempts newest first for the Owner's Session, and refuses and records anyone else", () =>
  withStore(async (store) => {
    await initializeOwnerAndProfile(store, { profile: "work", passphrase });
    const authority = createAuthority(store);
    const signed = await authority.signIn(passphrase);
    if (signed.kind !== "issued") throw new Error("Expected a Session");
    const owner = signed.issued.credential;
    expect(authority.authRejections(owner, {})).toMatchObject({
      kind: "read",
      value: { rejections: [], next_before: null },
    });

    const issued = authority.issueToken(owner, {
      name: "reader",
      profile: null,
      scope: "read-only",
    });
    if (issued.kind !== "issued") throw new Error("Expected a Token");
    for (const wrong of ["first wrong guess", "second wrong guess"])
      expect((await authority.signIn(wrong)).kind).toBe("auth_refused");
    expect(
      authority.authRejections(issued.issued.credential, {}),
    ).toMatchObject({ kind: "auth_refused", detail: "owner_required" });
    expect(authority.authRejections("not a credential", {})).toMatchObject({
      kind: "auth_refused",
      detail: "invalid_credential",
    });

    const all = authority.authRejections(owner, {});
    if (all.kind !== "read") throw new Error("Expected the refusals");
    expect(
      all.value.rejections.map((row) => [
        row.action,
        row.detail,
        row.actor_kind,
        row.actor_label,
        row.profile,
      ]),
    ).toEqual([
      ["read", "invalid_credential", "anonymous", undefined, null],
      ["read", "owner_required", "token", "reader", null],
      ["signIn", "invalid_passphrase", "anonymous", undefined, null],
      ["signIn", "invalid_passphrase", "anonymous", undefined, null],
    ]);
    expect(all.value.next_before).toBeNull();
    const text = JSON.stringify(all.value);
    for (const secret of [
      owner,
      issued.issued.credential,
      "wrong guess",
      "not a credential",
    ])
      expect(text).not.toContain(secret);

    const newest = authority.authRejections(owner, { limit: 3 });
    if (newest.kind !== "read") throw new Error("Expected a page");
    expect(newest.value.rejections).toEqual(all.value.rejections.slice(0, 3));
    expect(newest.value.next_before).toBe(all.value.rejections[2]?.seq);
    const older = authority.authRejections(owner, {
      limit: 3,
      before: Number(newest.value.next_before),
    });
    if (older.kind !== "read") throw new Error("Expected a page");
    expect(older.value).toEqual({
      rejections: all.value.rejections.slice(3),
      next_before: null,
    });
  }));
