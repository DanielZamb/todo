# http-m65-sse-revoke: a direct revoke on an open stream, its handshake errors and its client header

Branch `http-m65-sse-revoke`, from `line/surfaces` `edc4fffd37b5bd7deeafb4d6e2e87b72f936ea0c`, merged with `line/surfaces` `5549d9d8`
(main `7c0406ae`: the upload tie and P1 dfcaec55). The comparison target is candidate 15 at `d9a9ef9a`, compiled; the rewrite under test is built
offline from a fresh clone of the merged head `1450fe51`. The head SHA of this report's own commit is in the hand-off message, because a report
cannot cite the commit that holds it. It is the follow-up to Stage 1 (`docs/units/M6-4-M6-5-scenarios.md`) that the L2 ordered: it credits three
`sse.*` rows that the stream cut could not.

## What the Scenario shows

### http-m65-sse-revoke

`34` steps (6 HTTP, 28 on the stream surface), 411 expectations, 24 witnesses,
no normalization. The session is the M6-3 one: the Owner, a writer and a reader of m63-a, a Token of m63-b and an unscoped one. The reader's Token is a
**read credential under its own Profile**.

- **Setup and backlog** (`sr-create-a0`, `sr-open-reader`, `sr-open-owner-a`, `sr-ready-*`, `sr-back-*`): m63-a gets a Task, then the reader and the Owner each
  open the event stream of m63-a. Each backlog is exactly ids **3 and 4** (`AuthChanged` `issueToken`, the writer's and the reader's Tokens of m63-a) and **7**
  (`TaskCreated`); the issue of the Token of m63-b (5), the unscoped Token (6, no Profile) and the setup entries (1 and 2) are in neither stream. The Tokens are
  issued by the session setup before the first step, so the Scenario reads them as backlog replay and issues none itself. The credential ids and the Actor are
  captured at the reader's stream and bound at the Owner's.
- **A write after the opens** (`sr-fence-1`, `sr-live-reader`, `sr-live-owner-a`): position 8 is the very next frame of each open stream, so nothing sat
  between: the negative half of `authchanged` and the "frames continue incrementally" half of the stream headers.
- **The direct revoke** (`sr-revoke-reader`, `sr-after-reader-1`, `sr-after-reader-2`): the Owner revokes the reader's Token (`DELETE /auth/tokens/m63-reader`, 204). **No
  write wakes the stream**: the reader's next read is `effect/http-api/stream/failure`, `_tag` Fail, typed cause `Unauthorized` "revoked", exit 3, lastEventId "8", and the
  one after it is the end. On both builds. The revocation (position 9) and the reader's cut (10) leave **no frame on the Owner's stream**: after a second write
  (`sr-fence-2`, position 11, `sr-live-owner-a-2`) its next frame is id 11.
- **The handshake errors, apart from the stream** (`sr-open-*`, each an `open` that answers a response): the revoked reader 401 `Unauthorized` "revoked"; no
  credential 401 "invalid_credential"; a writer of m63-a on m63-b's stream 403 `Forbidden` "profile_scope"; an unsupported `x-todo-client` ("bogus") and a wrong-case
  one ("Electron") **400 `BadRequest` "Invalid request headers; check the endpoint schema and retry."**, exit 2. The Owner on a Profile that is not there opens a stream
  (200, `text/event-stream`, `no-store`) whose first frame is `ready` (`sr-open-absent`, `sr-ready-absent`), on both builds.
- **The accepted client values** (`sr-open-client-electron`, `-swiftui`, `-cli`, each with its `ready` frame): each opens a 200 stream. **The labels change nothing observable on the
  wire** (candidate 15 passes the value to a diagnostic kind, `apps/server/src/sse.ts:138-140`), so the Scenario shows that they are accepted and an unsupported one is
  refused, not what they label.
- **The rows** (`sr-rows`): the Operation log's refusals for m63-a, equal on both builds: position 10 `authenticate` `revoked` (the reader's stream cut) and 12
  `authenticate` `invalid_credential` `anonymous`. The refused `open` of the revoked reader writes no second row (same actor and detail within the minute).

## Differences witnessed, and their rows

| Ledger row | Witnesses |
| --- | --- |
| `http.header.contract-major` | 15 |
| `http.task-version.tasks-create.200.body` | 9 |

All of them are fixed literals on rows that were credited before: the contract header on every HTTP reply and every handshake (a stream or a refused open: 15
steps), and the Task Version on the three creates. Nothing else differs; the rest is literal or a captured id or instant bound to its echo.

## Ledger credit

| Row | What the steps show |
| --- | --- |
| `sse.frame.effect-stream-failure` | A read credential under its own Profile, revoked **directly** while connected, wakes the stream with no write; the typed failure and its end; handshake errors apart. |
| `sse.event.authchanged` | `issueToken` and the credential ids only in the same Profile: ids 3, 4, 7 and the next write at 8. The Tokens are issued by the session setup and read as backlog replay. |
| `sse.replay.stream-headers` | The handshake headers, the three accepted values, the 400 for an unsupported or wrong-case one, and frames after the open. **Not the labels**: they change nothing observable on the wire. |

**Not credited:** `sse.scope.absent-profile`. Its proof asks for an authorized absent-Profile read, no operations for another Profile, and a comparison before and after that Profile
becomes active. The Scenario shows the first half (the stream opens and is ready); it makes no write elsewhere and does not make the Profile active, so the row stays open.
The arm would be: after `sr-ready-absent`, a write in m63-a (nothing may reach the absent stream), then an `init` of that Profile, a write in it and the next frame of the same stream.

## The probes

Each is a list of the same steps with no expectation, run once on each build (`different` is the expected verdict).

| Probe | Verdict | Steps (candidate, rewrite) | Result sha256 |
| --- | --- | --- | --- |
| first | incomplete | 18 and 18 | `11471e00ea259bf1fa22cdae5280de3cf25c97bd3e721edd1929306205ac2aa7` |
| second | different | 33 and 33 | `7917b33a3580880e29952d1a39b918d19db0eff18ea2585d9edefd09224e648a` |
| third | different | 34 and 34 | `981d0f589d9918a3ccfc12c0be50311a0b1fcf302e5fca5a8d57983de5838a3c` |

The first stopped at `sr-after-owner-a-1` (18 steps): it expected a frame for the revocation on the Owner's stream and none came on either build (the read waited out its 12 s deadline),
which is the answer in the form now stated by `sr-fence-2` and `sr-live-owner-a-2`. The second answered the handshake refusals and the client values and found that an absent Profile's stream opens;
the third added its `ready` read.

## Mutants and tests

The test (`harness/test/m65-sse-revoke-scenario.test.ts`, 8 tests with literal values) pins the step order, the rules each step uses, the counts, the witnesses with their literals, both backlogs,
the fence frames, the revoke and the failure, the Owner's next frame, the five refusals and the absent Profile's stream, the three client values and the rows.
**103 mutants of the Scenario file, 103 red on a named test** (`out-sse-revoke-json-20261122-091521.jsonl`, sha256 `999183263aa1d8213e25ddb82ebc4ba83b05e5ab06f8034c3bcfc2a6a288d929`): each changes one status, body, header, id, position, binding, witness,
capture, tie or surface. The first run left three green (the Task's title and position at `sr-create-a0` and the Owner's Actor binding), now asserted, and one red only by a load error (a forward
binding), replaced.

## The opposed pairs

Candidate 15 against the rewrite built offline from a fresh clone of `1450fe51`, one window: the whole harness suite first with no rerun (83 files, 693 tests), then two pairs.

| Verdict | Steps (candidate, rewrite) | Unwitnessed | Result sha256 |
| --- | --- | --- | --- |
| matched | 34 and 34 | 0 | `0867a6871f30e629acfddfb1aad8b3d6daa7873df8d277c02f1ab77028743e29` |
| matched | 34 and 34 | 0 | `7abdd4531d7ad94bb0a02178947e44f5f5505b56523b195ccc719bbdb5f14a4e` |

### Two more pairs on the line build

After the line moved to `7d9129d92743a2a4f2d7e0351ecd05af59a1361f` (main `8be65335`, P2 e4215ea6) and was merged into this branch (`16a45490c4fb0391b1a6bb8bb14c17536c62ecff`, tree
`4d9c18e69c07ded278101df6fa5ba5afea03c500`), the Scenario ran again on the line's rewrite: built offline from a fresh clone of `7d9129d9` (`todo`
`74bab34c335079d24f7f730833e14c497e1d452daf3192ee43804db1db649af8`, `todo-server` `ff012caa5bcbb51cf9ce3832580ec92ea154897c91ca6cc039a4b5b11cf92088`, engine `30f339f1…`, contract `edfd1447`). This branch
changes only `harness/**`, docs and the Ledger, so its binaries are the line's. One window, 10:11:01 to 10:11:37, by `run-line-sse-revoke.sh` (sha256 `89388629a1179cc4ece86056bd0aee8d87e3b151b20cbb36c25a3e9de320c6a9`): the checks of
HEAD, tree, the build against its receipt and candidate 15's receipt, 14310 and `~/.todo`, then the whole harness suite once (83 files, 693 tests), then two pairs.

| Verdict | Steps (candidate, rewrite) | Differences | Unwitnessed | Result sha256 |
| --- | --- | --- | --- | --- |
| matched | 34 and 34 | 11 captures, 24 Ledger witnesses, 35 bindings | 0 | `54eddeaee9be6b1afea64b923389dad6b77d8fb449c0b8ebeb31e46b359b429a` |
| matched | 34 and 34 | 11 captures, 24 Ledger witnesses, 35 bindings | 0 | `3dcc92a0d3530ff52e4a4d779b5fa68f65dc18f583b53aac3d6b159e0a625934` |

The same Scenario also matched once in the position batch's first use, on the build of the combined branch (`cf46c487`; result sha256 `165b8f36dfb5bc59…`, first 16 digits).

## Commits

- `16a45490c4fb0391b1a6bb8bb14c17536c62ecff` Merge line/surfaces 7d9129d9 (main 8be65335, P2 e4215ea6) into the SSE revoke Scenario
- `7484f63ea7a2fa878ac0fdb619bdf6b9a662e55e` Credit three SSE rows that http-m65-sse-revoke shows
- `0f8226a4f426b7c6af380668e27262651a1bbab7` Report the SSE revoke Scenario

- `85a30c35debb5a029854c85258a78d294d041beb` Read the absent Profile's ready frame in http-m65-sse-revoke
- `c5d9d6ff4d0c1f5cd4740f5b739ee5929bdf1f5e` Plan a read of the absent Profile's ready frame in http-m65-sse-revoke
- `1450fe513aec8f8f609454d139685df98993a325` Merge line/surfaces 5549d9d8 (main 7c0406ae, the upload tie and P1 dfcaec55) into the SSE revoke Scenario
- `17c61e31d968e14b08f1137c834fba696e34957a` Add the HTTP Scenario http-m65-sse-revoke: a direct revoke of a read Token on an open stream
- `ee1a4422574b5d6724429c2a94a44c121858a50a` Read the Owner's stream for a second write, not for a revocation frame, in http-m65-sse-revoke
- `302f64c9620c07bda07295ab06d240d77fc2026a` Plan the 32 steps of http-m65-sse-revoke and register the Scenario
