# v8-store: a real schema-8 database

Provenance for `v8-store/`, the database the packaged Snapshot test migrates
(`packages/store/test/snapshot-runtime.test.ts`, "packaged Snapshot Store on a
schema-8 database"). Machine-readable record: `v8-store.provenance.json`.

| Fact | Value |
| --- | --- |
| Written by | M6-2's server, merge commit `ec91035d1fbf58db73765c325462eaae8543aa54`, the build that shipped schema 8 |
| Recipe | `scripts/packaged/v8-fixture.ts` |
| `user_version` | 8, the big-endian integer at byte 60 of the closed `todo.db` |
| Total size | 352,720 bytes in 5 files |
| SQLite Engine | 3.54.1, the vendored amalgamation, read through the packaged sidecar |

## Files

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `todo.db` | 176,128 | `ab1ff2bcbbf78b20a9349d97161ee175587a9086573ae01231688b35faeddb10` |
| `todo.db.owner` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `todo.db.cursor-key` | 32 | `5361e3314a35021fa4be0bade8f95fe05a4afa8090055bf1021125824c10b4d4` |
| `snapshots/6b28e174-0be0-4e54-bd66-4047ee37d240.sqlite` | 176,128 | `ad3c2faac33ed4ee981ff45eb61ff8970c9be7736955e0ad18bfded85543e097` |
| `snapshots/6b28e174-0be0-4e54-bd66-4047ee37d240.json` | 432 | `c42ee5194ccfd45a4c5aa45047aa64c57cb8865245c75efc55200198e5dbe15f` |

## Recipe

The recipe extracts `ec91035d` with `git archive`, installs and builds its
server, and runs it under the section 5 isolation profile on a scratch home and
an ephemeral port. Then it:

1. provisions one Profile, `work`, with a random passphrase;
2. signs in;
3. creates two Tasks, the first with the description `M64_V8_PRIVATE_MARKER description`, the second titled `m64 v8 neighbour`;
4. imports one item with external id `m64-v8`;
5. stops the server with SIGTERM, which checkpoints the WAL, and copies the files.

The Task id the test needs is in the provenance record as `task`, and the packaged
suite's manifest reads it from there for `TODO_SNAPSHOT_V8_TASK`.

## Contents

Tables and row counts, read through the pinned Engine before any migration:
`credentials` 1, `op_log` 5, `owner` 1, `profiles` 1, `projects` 0, `series` 0,
`store_state` 1, `tags` 0, `task_dependencies` 0, `task_history` 3, `tasks` 3.
The one stored Snapshot, "before import request" at operation 4, holds two Tasks.
`snapshots/` holds that Snapshot's database and manifest.

## What was changed after the server wrote it

One thing. The server records the absolute path of the Snapshot file in the
Snapshot manifest. A tracked file may hold no machine path, so the recipe rewrites
`path` to `snapshots/<id>.sqlite`. The Store replaces `path` with the real path on
every read, and `sha256` is the checksum of the unchanged `.sqlite` file. The
manifest ends in a newline because Biome formats tracked JSON.

## Secrets

The files hold an Argon2 hash of a random passphrase that the recipe discards, a
random cursor key, and no credential. Nothing in them opens any real data.

`todo.db.cursor-key` is 32 bytes of scratch test data that the recipe's server
generated for its throwaway database, not a real secret. `todo.db.owner` is an
empty marker file. Both stay because the packaged test copies the four names
`todo.db`, `todo.db.owner`, `todo.db.cursor-key` and `snapshots` explicitly
(`copyOld` in `snapshot-runtime.test.ts`), so the copy fails if either is missing,
whether or not the Store would recreate it.

## Using it

Git keeps no owner-only modes, and the Store refuses a Snapshot file that is not
0600 or a directory that is not 0700. The clean-clone gate therefore copies the
fixture into its temp root with those modes and passes the copy through
`TODO_SNAPSHOT_V8_DATABASE`. The test migrates that copy, never the tracked files.
The ordinary test `v8-fixture.test.ts` keeps the tracked files honest in
`pnpm check`: the header says schema 8, and the pinned Engine reads the listed
tables and row counts.
