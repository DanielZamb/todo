# M2-7A server authority and local provisioning

M2-7A adds persistent credentials, named Store authority, and the local
provisioning listener. The private packaged entry opens the real Engine, Store,
and listener in one scope. Three separate HTTP runs mount the five real
credential handlers on owned ephemeral loopback ports. M2-7B owns the public
server lifetime, the remaining HTTP bindings, and List. Task
`6bf9df92-d51e-477f-83ae-e8e7ff86e07a` stays open for that unit.

## Candidate 15 behavior

The lines below refer to candidate 15 commit `d9a9ef9a`.

| Behavior | Source |
| --- | --- |
| Optional owner setup precedes Profile creation. A later Profile failure preserves a successful setup. Existing owner plus another passphrase refuses, while Profile-only init still succeeds. | `apps/cli/src/main.ts:468–502`, `packages/domain/src/commands.ts:338–363`, `packages/domain/src/store/store.ts:408–428` |
| Legacy `--password` prints the argv warning. The CLI checks an explicitly empty `--profile` before setup and returns `invalid_args`, exit 2, with `--profile must name a Profile`. | `apps/cli/src/main.ts:476–496`, `apps/cli/src/credential-profile.ts:18–31` |
| A new Profile name has a 200-character limit. An existing id or name can be longer. The CLI maps invalid setup passphrase or an existing Owner to `auth_required`, exit 3, with `invalid or expired session`. | `packages/domain/src/commands.ts:338–363,1531–1548` |
| The KDF records Argon2id version and parameters in the PHC string. Setup uses 65,536 KiB of memory and time cost 3, with Bun supplying the parallelism. Both credential kinds use a CSPRNG for 32 bytes of secret and 16 bytes of id. The stored digest is SHA-256 of the entire prefixed credential. Sessions expire after seven days, with no renewal on use. | `packages/domain/src/auth/auth.ts:362–374,768–773,813–871,939–953` |
| Access Token names are unique and listed in name order. A Token may specify a Profile and read-only or read-write scope. The default expiry is 90 days. Issuance rejects a missing Profile, a duplicate name, or expiry at or before the decision time. Revocation by name records only the first change. | `packages/domain/src/auth/model.ts`, `packages/domain/src/auth/auth.ts:1042–1070,1104–1154` |
| Four sign-ins may be admitted at once, with one verification running. The tenth wrong attempt starts a one-hour lock. Locked and busy return HTTP 429 with a date or null, respectively. The Writer rechecks the lock and owner hash before recording the result. Sign-in History survives restart, and existing Sessions and Access Tokens work during a lock. | `packages/domain/src/auth/auth.ts:377–391,455–533,908–937`, `apps/server/src/server.ts:1218–1245` |
| Show and other protected reads check credentials and scope before classifying data. Task writes recheck access inside the mutation. The audit stores supported action, actor, Profile, detail and credential id facts, with minute-level coalescing for repeated refusals except wrong passphrases. | `packages/domain/src/auth/auth.ts:535–661,732–810,1740–1793,1891–1916`, `packages/domain/src/auth/rejection-history.ts`, `apps/server/src/errors.ts:10–30` |

An inert fixture using candidate 15's Effect 4.0.5 flag and Profile
schemas reached the domain decoder for an empty name and produced
`SchemaError(Expected a value with a length of at least 1\n  at ["id"])`.
That is the domain comparison. The actual CLI performs the earlier
credential-profile check described above.

## Store and server interfaces

- `createAuthority` binds `signIn`, `signOut`, `issueToken`, `listTokens`,
  `revokeToken`, `showTask`, `taskHistory`, `authorizeProfile`, `append`, and
  `revalidate` to one Store. Sign-in and setup run the asynchronous KDF between
  short leases. The decision Writer rechecks the state observed before the KDF.
- Show and History resolve credentials, check scope, and read the projection on
  one Reader. An allowed request for an absent Profile has its own result.
  Scope refusals take precedence. A `ProfileGrant` retains a verified id and
  Profile inside the authority binding. The caller can neither construct the
  grant from an id nor use one in a different binding. Feed revalidation can
  use that id without retaining the bearer secret.
- Authorized Append verifies write scope before reading Generation, Version or
  any Task. It rechecks the credential in the separate refusal Writer before
  reading a Conflict witness, and again after an awaited wake before returning
  a committed Task. A post-wake change to the internal Generation also fences
  the result. A wake takes no credential or request data. Existing trusted
  Append callers can request a positioned result through
  `includeOperationPosition`. The named authorized binding supplies it on
  commits.
- Migration v6 adds guarded Owner and credential tables, an index for repeated
  auth refusals, and `store_state.public_generation`. Shared persisted
  `AuthChanged` and `AuthAttemptRejected` codecs decode the durable rows.
  Existing Profiles and History retain their layout. Profile creation itself
  has no auth History row, matching candidate 15.
- `@todo/domain/credentials` holds the mechanically moved `AccessScope`,
  `CredentialInfo` and `TokenOptions` Schemas. Store and Contract use the same
  objects. `Passphrase`, `IssuedCredential` and the wire operation position
  stay in Contract. The Domain purity guard covers crypto imports and direct
  use of `Bun.password`. Store has no dependency on Contract.

## Provisioning connection and cleanup

`@todo/contract/provisioning` defines `{kind:"init", profile, passphrase?}`.
The reply is `{kind:"initialized"}` or `{kind:"refused", code}`. Codes are
`invalid_request`, `invalid_passphrase`, `owner_exists`, `invalid_profile`,
`storage_failed` and `busy`. `invalid_profile` also carries a reason of
`empty` or `too_long`. The latter maps to the candidate 15 message
`Profile names have at most 200 characters.` The caller half-closes after one
frame. Each direction uses a four-byte unsigned big-endian length followed by
strict UTF-8 JSON, with an 8 MiB payload limit. The listener admits one request
at a time and gives a second connection a typed busy reply without buffering
its request. Mutable incoming chunks, header and frame buffers are cleared
after use. The encoder clears its temporary bytes after copying them into the
returned frame. JavaScript strings have no supported erasure guarantee.

`provisioningSocketPath` appends `.sock` to the canonical database path. The
listener holds the original Store owner lock, reserves a short owned 0700
directory, binds there, sets the socket to 0600 and publishes an exclusive
hardlink. Existing Node and Bun runtimes unlink their bound name on close. A
separate published name lets Todo remove it only when its device and inode
match. The private stage remains reserved until close. On restart, while
holding the database lock, the listener can remove an owned stale public
socket and reclaim its stage when the staged socket's owner, mode and inode
match. Files, symlinks and directories at the public path are preserved.
The 16 candidate stage directories bound accumulation if a process dies
before publication or the public link was moved. A stage without matching
evidence stays in place. If all candidates are occupied, startup reports the
candidates and refuses.

The macOS check uses the canonical path's UTF-8 byte length, including the
Darwin `/var` to `/private/var` resolution. Both the actual bind path and
public path must have fewer than 104 bytes. The packaged fixture connected
through a 103-byte multibyte path with a 103-byte stage bind and refused
a 104-byte public path before serving. The diagnostic is
`Provisioning socket path uses 104 UTF-8 bytes. macOS requires fewer than 104 bytes.`
SURFACES maps the startup diagnostic to `server_required`, exit 1.

## Public Generation and private Cursor

Candidate 15 takes its public generation from the latest `DatabaseRestored`
or uses `initial` on a fresh database. A Purge leaves that value in place.
See `committed-operations.ts:121–132`, `snapshots.ts:296–308,574–587` and
`store/store.ts:1219–1250` in its domain package.

`readPublicPosition` reads the persisted public value and the relevant sequence
on the held lease. Token issue and positioned Append call it before commit.
The existing `ReadCut.marker` keeps the private counter and sequence.

| Current publisher | Source and check |
| --- | --- |
| Task write reply | `append/append.ts` captures the position under the Writer. The M2-4 packaged consumer in `apps/server/test/fixtures/task-fields-store.ts` checks the literal `initial` for an actual write. Its preview omits the position. |
| Access Token reply | `authority/owner.ts` captures the position under the Writer. `apps/server/src/auth/handlers.ts` sends it unchanged. The typed HTTP caller asserts `initial` and the committed sequence. |
| Bootstrap, Through and Patch | The native `packages/sync/test/consumers/sqlite.ts` uses the Store value for the initial and replay cuts. The pure scope and M3-1 wire fixtures hold supplied strings. |
| Legacy reload and raw Restore | `authority-generation.ts` folds the real Store value into the carried Reload codec. The shared raw `DatabaseRestored` codec preserves the recorded value. Live reload and Restore are later units. |
| Signed Cursor | `authority-generation.ts` signs from the private counter while Bootstrap uses the public string. A scratch counter bump leaves `through.generation` at `initial` and the old signed Cursor yields exactly `{kind:"reset", reason:"generation_changed"}`. A non-default stored public value reaches Bootstrap, reload and Token issuance. A private counter bump during wake suppresses the Task and its positioned reply. |

## Spans and Budgets

The auth binding emits the shared `authentication` Span with metadata-free
timing and outcomes. It covers sign-in admission and verification and the
credential checks on Reads, Writes and post-wake revalidation. Existing
`wal.begin`, `wal.body`, `wal.commit`, `wal.rollback`, `database`,
`task_materialization`, `history_decode` and `engine_load` observations
remain in use. The fixture writes auth Spans to the packaged Recorder and
checks its persisted bytes for credentials.

| Interaction | Budget endpoint |
| --- | --- |
| C01 `init` and `login`, I01 `signIn` | Provisioning or sign-in result and stdout drain, or the first authorized rendered view. Startup includes `engine_load` where cold. |
| C01 `logout`, I02 `signOut` and `sessionExpiry` | CLI result and stdout drain, or the signed-out view with credential-scoped state concealed. |
| Owner Token issue, list and revoke | Result or refusal visible to the Owner. |
| C02 `show` and `history`, I07 and I15 | The authorized Task or History, or refusal, visible at the existing endpoint. |

Each row uses the 20 ms median and 300 ms p99 end-to-end Budget. These are
references to the existing inventory and request stages. No paired Bench
measurement was taken. Production HTTP `handler`, `encoding`,
`response_handoff` and `body_completion` join the complete route lifetime in B.

## Proof and handoff

- Baseline frozen install and full compile exited 0, including the sidecar.
  The independently gated v5 base was fast-forwarded before the migration.
  The exact §5 profile passed all five Node controls under the shared lock, on
  owned listeners. The controls and every compiled run used scratch homes.
- The compiled pre-fix listener refused a successful reacquisition with 78
  and `EEXIST` after SIGKILL. The fixed packaged case restarted twice, ran
  init on each listener, and left neither of its socket names after a graceful
  exit. A simultaneous second owner refused with 78 before reaching the
  socket. The regular replacement kept both its inode and bytes.
- The packaged runtime exercised distinct filenames in one directory and
  separate directories in one HOME. A separate Node process could neither
  traverse that HOME nor connect when its execute bit was removed. Restoring
  the bit let a process initialize through the same listener and inode.
  An 8,193-character existing selector succeeded. A new one refused, with
  the successful owner setup still visible after reopening. Oversized,
  truncated, trailing, invalid UTF-8 and unknown-field frames produced no
  setup or Profile side effect.
- The typed HTTP caller checked the exact 401, 403 and locked 429 bodies.
  Loopback requests checked the major header, busy 429 with null
  `locked_until`, empty 204, and sanitized 500 on a real rolled-back Token
  issue. The fixture exercised expiry at the exact cutoff, revoke twice,
  sign-out, pre-disclosure authorization, refusal Writer recheck, and
  post-wake access and Generation fences. After reopen it decoded every auth
  fact with the shared History codec and checked the Argon2id PHC parameters,
  the stored digests, and absence of plaintext in database, WAL and Recorder
  bytes. The outer standalone supervisor checked argv, environment and normal
  output with a generated passphrase supplied on stdin.
- The packaged suite is two selected cases with exit 0. The default gate
  skips both packaged cases. Eighteen compiled rule mutants exited 1 at the
  selected case, covering shutdown identity, staged inode/mode/uid, restart,
  trailing input, owner-only and scoped access, read-only writes, the refusal
  Writer and wake checks, lockout, expiry, both public Generation substitutions,
  the private Cursor fence and transaction acknowledgement. The uid subcase
  compares controlled metadata against a real owned socket. Each mutant was
  hashed and removed before the next compile. The lockout mutant was rerun
  with a status assertion that avoids printing an unexpected issued reply.
  It returned 200 where the test requires 429.
- The former v3 migration fixture left the v6 column behind when downgrading
  its scratch database. A packaged run reproduced the duplicate-column
  failure. The corrected fixture removes the v6 additions before setting
  v3. All 15 packaged Task fields cases passed, and the separately compiled
  native Sync Store consumer passed.
- The declarations of all three moved Schemas compare byte for byte. The
  packaged assertion checks shared Schema identity. The regenerated OpenAPI
  check exited 0. The committed document remains 578,960 bytes with fingerprint
  `c526a46f0e2aa1a908662d2f9e1c566d1bf0fffac00b705ec4b925bf8331fbdb`.
  The purity guard refused injected `node:crypto` and `Bun.password` uses
  with exit 1 each. The file was restored before the gate.
- Detailed runs are in `.scratch/baseline.log`, `.scratch/controls.log`,
  `.scratch/restart-before.log`, `.scratch/final-evidence.log`,
  `.scratch/mutants/`, `.scratch/codec-audit.log` and `.scratch/check.log`.
  The locked full check exited 0. The author's clean-clone gate on
  implementation commit `9a3a6001cc712849a3f27c4af539759f92b69774`
  exited 0. Its output is in `.scratch/clean-clone.log`.
- Production files are in `packages/store/src/authority`, the Append and
  SQLite boundaries, Contract's provisioning subpath, and `apps/server/src/auth`
  and `apps/server/src/provisioning`. The Domain addition is
  `packages/domain/src/credentials/index.ts` plus the existing History
  exports. Fixture updates cover the named position publishers and migration
  assertions. Dependency changes and CLI friction entries are zero.

Proof level **logic passes** includes the real packaged fixture. **Looks right
in a capture** and **used for real** remain open. The report claims no Oracle
parity or measured Budgets. The public 13-operation server assembly, List,
feed delivery, client-core provisioning, setup flags, and installed lifecycle
have separate work. No macOS reset, public Restore or Purge operation was
added here.

## L2 review

**Structure verdict — PASS.** The server binds a named authority to one Store.
Owner setup, sign-in admission, credential lookup and audit have distinct
owners. The socket listener owns staging, publication, recovery and close.
Append checks the credential on its Writer and on the separate Writer that
records a refusal. I inspected the 619-line credential fixture across sign-in,
revocation, restart and rollback. Its phases reuse the same database to check
durability. The other touched fixtures over 600 lines carry the migration and
position expectation updates. The three Domain declarations matched their
original text at 123, 371 and 231 bytes. The generated document matched all
578,960 bytes, including whitespace.

**Post-implementation review — PASS.** A separately compiled caller provisioned
two Profiles through the socket, reopened the Store, and verified the Argon2id
parameters and three stored credential digests. It observed the one-hour lock
after the tenth failed sign-in across a restart and the Session expiry at seven
days. When a write's wake revoked the Token, the caller received only the
revocation. The Owner could still read the committed Task. The same caller
observed 30 authentication Spans, the fresh public position on a Task and a
Token, and a signed Cursor reset after a private Generation increment. The
public Generation stayed `initial` across that increment. Changing the
persisted public identity reached the next Token reply.

The independent clean-clone gates for the implementation and the author's
report exited 0. The integrated locked check exited 0. Both selected native
cases passed on the integrated tree, including restart after two hard kills.
The first L2 test invocation omitted the fixture's required Node executable.
The corrected invocation passed both cases using the installed executable
and the same isolation profile. L2 evidence is in
`.scratch/l2/gate-authority-{implementation,report}.log`,
`.scratch/l2/authority-review-native.log`,
`.scratch/l2/authority-declaration-audit.log`,
`.scratch/l2/authority-native-suites-final.log` and
`.scratch/l2/authority-line-locked.log`.

No product finding remains from this review. The approved 16-directory bound
applies to unpublished or externally moved sockets. The next unit owns actual
endpoint discovery, the full public server and the 13-operation acceptance
run. Logic passes. Capture and hands-on use remain open.

Review recorded 2026-11-21 07:30:20 -0500.

## Owner setup position

The local `initialized` reply can now carry `operation_position`. The
owner setup Writer reads the public Generation in the same transaction
that appended `AuthChanged`, using the sequence returned by that insert.
The reply is sent after the separate Profile transaction succeeds.
Profile-only initialization and all refusals omit the field, including
an overlong Profile name after the owner has already been created.

A public client made ten calls to the compiled server over three private
Unix sockets. First setup returned `{generation:"initial",seq:1}`. After
a short-passphrase rejection it returned `{generation:"initial",seq:2}`.
The fixture read the rejected and committed History rows at 1 and 2.
Fresh, existing and new Profile-only calls returned just `kind`. The client
mapped the long name to exit 2 and the exact 200-character message, and a
subsequent setup to `auth_required` with exit 3. A separate fixture
preserved the restored public Generation. The CLI owns its `generated_at`
clock and JSON presentation.

The previous server failed the first-setup literal. Removing the reply
field failed the same assertion, and substituting sequence 1 failed the
post-refusal literal. Both compiled mutants exited 1 at the tests. The
restored codec test, packaged authority, HTTP, lifetime, Store, Trace and
feed suites and the locked check passed. Evidence includes
`init-public-client.log`, `init-position-authority-green.log` and the
two `init-*-mutant-assert.log` files under `.scratch/l2/`. The HTTP
document and contract major are unchanged.
