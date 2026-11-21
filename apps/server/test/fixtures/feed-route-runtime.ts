import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { openStore } from "@todo/store";
import { Effect } from "effect";
import { loadCursorKey } from "../../src/feed/key.ts";
import { boundaryCases } from "./feed-runtime-boundaries.ts";
import { fenceCases } from "./feed-runtime-fences.ts";
import { replayCases } from "./feed-runtime-replay.ts";

const [, , root, mode] = process.argv;
if (!root) throw new Error("A private scratch root is required");

const database = join(root, "store", "db");
const options = { path: database, walByteLimit: 8 * 1024 * 1024 };
const checks =
  mode === "replay"
    ? replayCases
    : mode === "boundaries"
      ? boundaryCases
      : mode === "fences"
        ? fenceCases
        : undefined;
if (!checks) throw new Error("Expected a feed runtime case");

const result = await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const reserved = `${database}-selection.cursor-key`;
      const denied = yield* Effect.result(
        openStore({ ...options, path: reserved }),
      );
      assert.equal(denied._tag, "Failure");
      assert.equal(existsSync(reserved), false);
      assert.equal(existsSync(dirname(reserved)), false);
      const store = yield* openStore(options);
      loadCursorKey(store.databasePath);
      const sidecar = `${store.databasePath}.cursor-key`;
      chmodSync(sidecar, 0o644);
      assert.throws(
        () => loadCursorKey(store.databasePath),
        /Expected a private 32-byte Cursor key/,
      );
      chmodSync(sidecar, 0o600);
      const proof = yield* checks(store);
      const staging = join(root, "snapshots");
      mkdirSync(staging, { mode: 0o700 });
      const snapshot = join(staging, "snapshot.db");
      store.copySnapshot(snapshot);
      assert.equal(existsSync(snapshot), true);
      assert.equal(existsSync(`${snapshot}.cursor-key`), false);
      return proof;
    }),
  ),
);
console.log(JSON.stringify(result));
