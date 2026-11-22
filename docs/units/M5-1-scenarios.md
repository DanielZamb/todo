# M5-1 Catalog and planning view Scenarios

## Ordinary clock

Run `harness/scenarios/http-m51-catalog-views-ordinary.json` against each stock server with its own database and served OpenAPI document. Install the same version-7 Profile facts for `work` and `foreign`, both named after their id and created and updated at `2026-06-01T00:00:00Z`. Verify each side's Project, Tag and Profile setup through its public reads. Create one closed work Task and one open foreign Task before the compared Create. The setup has five credential events, the closed Task's Create and transition, and the foreign Create. Keep both setup receipts, all HTTP bytes and each server's identity.

| Compared request | Literal or same-build binding |
| --- | --- |
| Create the work Task as `ordinary-writer` | Follow up is due May 31 and scheduled June 1. The request names Queue 2 and Tags zeta, alpha. The reply binds the id, creation instant and sequence. The update instant matches the creation instant. The public position is `initial:9`. |
| Projects as `ordinary-read` | Queue 2 has one open Task, Queue 10 has zero. The complete array fixes ids, names, timestamps and order. |
| Tags as `ordinary-read` | alpha, empty and zeta have open counts 1, 0 and 1. Only work's Tags appear. |
| Today view as `ordinary-read` | Overdue and Scheduled today each contain exactly the created Task. Due today is empty. Both copies carry Tags in the returned order alpha, zeta. |
| Catalog as `ordinary-read` | Overdue contains the created id, and both other groups are empty. The returned Task appears once. The visible Profile has two visible Tasks and one open Task. All, Today, Overdue and Scheduled each count one. Inbox counts zero. |
| Repeat the Catalog query | Send the preceding response's generation, sequence, day and stamp. The numeric sequence travels as decimal text. The complete response has exactly `unchanged: true`, position, day and stamp with their preceding values. |

Both reads use a fixed UTC clock of `2026-06-01T12:00:00Z`. Catalog requests use `view=today` and `tasks=matching`. The changed Catalog supplies each build's stamp to its own conditional request and unchanged response. Generated Task ids and instants bind from the first request. Normalization is empty.

Six contract-header witnesses and twelve Version-field witnesses cover the four exact Task locations. On the Today view, each Version witness checks the Task at its own indexed pointer. Array lengths independently assert membership even when both builds return the same unwanted extra Task. Input bindings with `format: "decimal"` can carry a safe nonnegative numeric Catalog position sequence into a Catalog `known_seq` query. The HTTP driver still receives regular string query parameters. All other output fields participate in the structural comparison.

The local packet `M5-1/ordinary-overlap-first-c15-and-draft` contains 48 files. Its manifest is `e54c2095c3f463a463d33482759ab054c38c5b1c5a61110a36bd05d072d920eb`. A protected replay of the candidate and provisional rewrite response bytes completed six requests on each side with 18 witnesses and zero unexplained differences. Twelve changed responses failed, including duplicate membership on both builds, an incorrect Version only on the second Today copy, swapped Tag order, foreign data and an extra key on the unchanged response. The release census found both process groups empty and the scratch root gone. The focused run passed all 35 cases. All 15 source-rule removals failed at their selected assertion or registry check, with source SHA-256 and exit codes recorded in `m51-reviewed-mutants.log`. Earlier collectors expected a different assertion class and exited 1. The final collector exited 0.

## Ordinary stock evidence

Each of the two serial Oracle runs of `http-m51-catalog-views-ordinary` completed all six steps on both stock builds. Each matched 18 declared differences, with zero unexpected and zero unwitnessed differences. The 106-entry private archive `M5-1/ordinary-stock-aee46458` has manifest SHA-256 `3b22e3c51330dcf88bdbaa0e3eee1785894f2871392af814e325b8f0254fb358`. The combined results are `ba80de2d01bf54a17c2af4c274912ef2c2d29a528a7aeba5a10851330dc99879` and `7cc20c3b492f68e786764b6a2423fb419f8274fa52a638d7d6be4e9011b15aec`.

| Build | Source | CLI SHA-256 | Server SHA-256 |
| --- | --- | --- | --- |
| Candidate 15 | `d9a9ef9a8f7f1c49ba309025d33016471389669f` | `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3` | `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Rewrite | `aee46458103b64f50e01c6697c54e9728f51d2e4` | `b288b9009139c353d19cebeb530c81d75dd4c6caa623e24864cca550def84ed1` | `485101a547ad6f11298deadfb355f8323489c71ed34eb9b9390229212cd4e807` |

The harness was `50c1b3e34d803511bd2ce6171cb3adf53a89ba8d`. The Scenario SHA-256 was `29ad3acb23dc191ff16547f4ee84df3ca390e07932317bf2e7738ac109853d6f`. The rewrite Engine SHA-256 was `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`.

SURFACES verified the manifest, both Oracle digests, and each of the 24 saved HTTP bodies against its observed status, media type, header witness and parsed result. All four conditional requests used that build’s own position, day and stamp. The four Task ids and eight scoped Token ids were distinct. Each database had nine committed operations, including the foreign Task at sequence 8 and the compared Create at 9. The census accounts for 96 empty process groups and four closed listeners.

The canonical assignment covers the scoped Projects and Tags reads, the independent Today membership rules for Catalog and view, and the two approved Task Version representations in those responses. The general Catalog and view rows still require their complete precedence and extreme-clock Scenarios. The header’s all-response requirement also stays open.

## Catalog stamps across Store schemas

For an ordinary Catalog read, the Oracle derives the expected stamp from the serving Store's recorded SQLite `user_version` and the visible Profile tuples in response order. Each tuple contains `id`, `name`, `created_at` and `updated_at`. It hashes the UTF-8 JSON representation of `[user_version, tuples]` with SHA-256. The adapter supplies the observed integer as `session.storeUserVersion` for that build. The changed public response supplies the tuples. Later requests and unchanged responses bind the stamp returned by that same build. The Bulk Scenarios also verify the named writer against its public issuance. [Stamp validator](../../harness/src/oracle-catalog.ts)

In the archived ordinary fixture, candidate 15 and the v7 rewrite returned `173f94c6b17886fcf7755bf94ba804375d6eeddb7dea97d5eb0d1a8609b0bb2f`. The v8 rewrite returned `cf9749bd948f0791996bd399aa2714b5b14b194fb3d38eb1ad846b186a0396db`. The approved difference covers the stamp bytes. Both versions use the same conditional-read semantics. Candidate 15's two archived responses in `canonical-pair-1/candidate/17.body` and `18.body` retain their original v7 stamp. The six ordinary stock credits continue to use their original evidence.

Prepare the ordinary fixture on v7, close the server, then reopen that database on v8 and use its existing read-only Token. Run `harness/scenarios/http-m54-catalog-stamp-upgrade.json` before any further writes. Its first request presents the complete v7 tuple and requires a changed Catalog with the literal v8 stamp. Its second presents all four values from that reply and requires exactly `unchanged`, `position`, `day` and `stamp`. The day is `2026-06-01` and the position is `initial:9` throughout.

SURFACES verified all 35 members of `M5-4/catalog-v8-3c5095ba`, manifest SHA-256 `583ac25ddc4a186c27a1c96299233d525dd178f436f1c471f55e082912434a28`, and all five HTTP exchanges. The first v8 body differed from the v7 body only at `stamp`. Its bytes matched the unconditional v8 read. The changed and unchanged v8 bodies hashed to `ab7130a13e088a600682b6d23197c183a7f3aa222989c6c8996985c5327cc523` and `5e30cca2d5c34ebf13216bc2f0d7127271a4a591cd971b9ad235408bb1ea4de9`. The two stock server hashes were `953f2d298207a8a2a5a52760ada47c70efcf83398a9d4723d4af9d7acab12027` (v7, commit `42b9b6bc95104e67e6ab019f2fa11ff178927be4`) and `a5c82fa9a82d91cd00ef4dc51f455066bfeaa528ee8c74fef160f59253bc3fb9` (v8 working build `m54-v8-working-3c5095bacaaa26076c226a80ab31e33890e1e7b8184587aa7ceb10cfc507a9a7`). This packet establishes HTTP behavior. Final M5-4 package evidence uses a committed build.

The committed repeat used v7 `9eb8c06441d9a7cf6ec44f020971e4ecbd023a80` and v8 `350fa3900a3a7704d9f0c7bac5d45259f772b8ed`. Both used the pinned SQLite Engine. SURFACES verified all 35 members of `M5-4/catalog-v8-350fa390` against manifest `b452a5634f4a7a7fb01472d57869fcd03d19946b4100f0ccd73ce03a2384091f`. The v8 server SHA-256 was `fbb1eaedd4ec0a0926777e3380f446e7932943429ba00178e2363fafef0ab7f7`. The request with the old tuple hashed to `401a60acc568199f045f247c4ba44d8060fe25867b5ec80cb584553304d23641`. Its changed body hashed to `e9e399d4ecbb3bae61c5ff3429eb5ce8507810204b625c22e2d0eaf9bbbf76ed` and matched the unconditional body byte for byte. Echoing the new tuple produced the same four-field unchanged body as the initial v8 run. Both servers exited 0, both listeners closed and the checked scratch home was removed.

### One cross-schema witness per Store bump

Ordinary Scenarios carry no literal stamp. Each Store migration that changes `user_version` adds exactly one explicit witness on the same ordinary fixture, run on the migrated server before any further writes. `harness/scenarios/http-m54-catalog-stamp-upgrade.json` covers v7 to v8. `harness/scenarios/http-m63-catalog-stamp-upgrade.json` covers v8 to v9, for M6-3. Its first request presents the complete v8 tuple with known stamp `cf9749bd948f0791996bd399aa2714b5b14b194fb3d38eb1ad846b186a0396db`. It requires a changed Catalog with the v9 stamp `326cb13bf61bc7e97f5e678f4353a41d3398c21b7803cf507392a058c1c99704`. The second request echoes all four returned values and requires the same four-field unchanged body. The formula reproduces the v7, v8 and v9 literals, and a test asserts that. The genuine v8 and v9 same-cut HTTP pair comes from PLATFORM's M6-3 committed build.

`harness/scenarios/http-m66-catalog-stamp-upgrade.json` covers v9 to v10, for P2 d2546c83 (migration `0010`, which adds the actor columns to the Operation log). Its first request presents the complete v9 tuple with known stamp `326cb13bf61bc7e97f5e678f4353a41d3398c21b7803cf507392a058c1c99704`. It requires a changed Catalog with the v10 stamp `fd86dd03c0ab562d339df5adedcca2b8f97d69d1339355984d588b427b705517`. The second request echoes all four returned values and requires the same four-field unchanged body. The formula reproduces the v7, v8, v9 and v10 literals, and a test asserts that. The Scenario is one-sided like its two predecessors: it reads one migrated database, so there is no candidate 15 side. *The number in its name is provisional until PLATFORM names the milestone d2546c83 belongs to (the L2 asked; `m66` is the line it joins).*

PLATFORM ran it on one scratch database with the `work`-scoped read-only Token, under §5. The packet is `m63b-v8v9` in PLATFORM's line worktree `.scratch/l2/`. It has 34 files, and its manifest has SHA-256 `5ffa33733c7e955a9d394ed25e1aa050198c63a303991fa932ad0dc9fdde35f3`. SURFACES verified all 34 members against the manifest.

- **Servers.** The v8 stock server is build `ec91035d`, SHA-256 `6c3ceea4674f13d58f4a9756df6808acefb25881706ca41917ed9f00c538097d`. The v9 server was built at M6-3 merge commit `11a1cfa3f06389ffbe2b90bebd14f17ece3c30e6`, SHA-256 `f108d4685d2f8955552d6745756f5ed4610988ba3f5b161a2067f3a3541f2818`. Both use SQLite Engine 3.54.1.
- **Seed.** The seeded v8 cut is byte-identical to the archived v8 baseline.
- **Closed-file receipts.** These were read through a query-only handle after each server exited. The v8 server's file shows `user_version` 8 and the v9 server's shows 9, both at operation seq 9.

Five GETs ran with the M5-1 query (`view=today`, `tasks=matching`, `now=2026-06-01T12:00:00Z`, `time_zone=UTC`). All returned 200 `application/json`.

1. The unconditional v8 read returned stamp `cf9749bd…`, position `initial:9`, day `2026-06-01` and one Task. Its body has SHA-256 `e70c7d50…`.
2. Echoing that tuple to v8 returned the four-field unchanged body, `5e30cca2…`. Those bytes match the M5-4 v8 receipt.
3. Presenting the v8 tuple to the migrated v9 server returned a changed Catalog with stamp `326cb13bf61bc7e97f5e678f4353a41d3398c21b7803cf507392a058c1c99704` (body `32ae078a…`). Parsed, it equals the v8 body everywhere except `stamp`.
4. Echoing the v9 tuple returned exactly `unchanged`, `position`, `day` and `stamp` bound to request 3 (`82c0b896…`).
5. The unconditional v9 read is byte-identical to request 3.

SURFACES recomputed both stamps from the raw bodies and the closed-file `user_version`. Each equals the SHA-256 of `[user_version, Profile tuples]`, and the v9 value equals the witness literal. Requests 3 and 4 are exactly the two steps of `http-m63-catalog-stamp-upgrade.json`, and every expectation in that file holds on these replies. The receipts contain no credentials.

### The v9 to v10 packet (P2 d2546c83)

PLATFORM ran the same five-request shape on one scratch database with the `work`-scoped read-only Token, under §5. The packet is `d2546c83-v9v10` in PLATFORM's line worktree `.scratch/l2/`. It has 38 files, and its manifest has SHA-256 `5a1296f65a3f7e5f3ab99529a84e44f917cac9d3caa67f3298040ee9408cdde3`. The L2 verified all 38 members against the manifest on 2026-11-22.

- **Servers.** The v9 server was built at main `66bc59dc6a0d88cd1d06cb1ee720117d3be3a831`, SHA-256 `a9a8bf4817e6ef2b4e3849833079a377368a7e65f36f4b47e7c99a9460f61c2e`. The v10 server was built at `064d0eea33aa26ad5937a10fe7b5509911b59a6c` (P2 d2546c83's branch at that time), SHA-256 `ac36c4c542ae839e42a13f02db26f32e33d7c50eabdbc89b5f439b67a0245102`. Both use SQLite Engine 3.54.1, SHA-256 `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`.
- **Seed.** The seeded v9 cut has SHA-256 `0ca32d8a5c4b298108ee65c171f512d788dc2cf02479f05ffaea3dd65f828708`. It holds a second Profile, `foreign`, which the `work` reader's Catalog does not show.
- **Closed-file receipts.** These were read through a query-only handle after each server exited. The v9 server's file shows `user_version` 9 and the v10 server's shows 10, both at operation seq 9.

Five GETs ran with the M5-1 query. All returned 200 `application/json`.

1. The unconditional v9 read returned the v9 stamp, position `initial:9`, day `2026-06-01` and one Task (body `7305f282…`).
2. Echoing that tuple to v9 returned the four-field unchanged body (`82c0b896…`, the bytes of request 4 in the v8 to v9 packet above).
3. Presenting the v9 tuple to the migrated v10 server returned a changed Catalog with stamp `fd86dd03c0ab562d339df5adedcca2b8f97d69d1339355984d588b427b705517` (body `b82ec5e0…`). Parsed, it equals the v9 body everywhere except `stamp`.
4. Echoing the v10 tuple returned exactly `unchanged`, `position`, `day` and `stamp` (`2396291a…`).
5. The unconditional v10 read is byte-identical to request 3.

The formula reproduces the v10 literal from request 3's own Profile tuple: the SHA-256 of `[10, [["work", "work", "2026-06-01T00:00:00Z", "2026-06-01T00:00:00Z"]]]`. Requests 3 and 4 are exactly the two steps of `http-m66-catalog-stamp-upgrade.json`: a replay of the two reply bodies through the real runner against that file (`.scratch/evidence/M64-M65/work/replay-v10.ts`, no server and no port) passes every expectation, the second request presenting the v10 stamp bound from the first reply. The receipts contain no credentials.

## Catalog error precedence

The parity witnesses below belong to `http.operation.reads.catalog`. Candidate 15 validates the query in `packages/domain/src/catalog.ts` before reading the Profile. It checks the time zone before checking whether all four conditional values are present. For a decoded, valid query the authenticated read determines the credential, scope and Profile outcome. Only a known zone, a present Profile and read authority admit the spill difference under `http.planning-clock.early-years`.

| Exact case | Candidate 15 response and parity requirement |
| --- | --- |
| Absent Profile with an authorized credential, normal or spill clock | 404, `not_found`, exit 3. The message is `Profile not found; choose a Profile from GET /profiles`. |
| Foreign Profile outside the Token's scope, normal or spill clock | 403, `Forbidden`, message `profile_scope`, exit 3. |
| Unknown bearer, normal or spill clock | 401, `Unauthorized`, message `invalid_credential`, exit 3. |
| Revoked Token, normal or spill clock | 401, `Unauthorized`, message `revoked`, exit 3. |
| `time_zone=Unknown/Zone` with each of those four conditions and with the readable present Profile | 400, `invalid_args`, exit 2. The message is `Unknown time zone "Unknown/Zone"; send an IANA name such as America/Bogota.` |
| Present work Profile, Owner Session, only `known_seq=0` | 400, `invalid_args`, exit 2. The message is `known_generation, known_seq, known_day and known_stamp go together; send all four from an earlier reply, or none.` |
| Undecodable `known_seq=no` | 400, `BadRequest`, message `Invalid request query; check the endpoint schema and retry.`, exit 2. |

The 35-file candidate packet `M5-1/calendar-candidate-d9a9ef9a` has manifest `aefeae7bb67b4dd954eb4b7099ba0969bec11c40c48ac614c47b84fd28da7cea`. Its 15-request matrix preserves each raw body under `m51-c15-clock-precedence`. `present-spill.body` has zero bytes, no content type and status 500. The separate valid partial-tuple candidate body has SHA-256 `68e1e481a4caa0d254f52ac73e309a7f0df10cd5f02f9d6309faaec408ca92ff`. Error messages, status, exit fields and any UTC response timestamp remain observable. This section records candidate evidence. The ordinary six-step Scenario exercises the successful conditional read.

The partial-tuple matrix covers the same five authority classes. With only `known_seq=0`, both the ordinary clock and the below-minimum local day return the partial-tuple 400 in all five cases. Adding `time_zone=Unknown/Zone` makes the unknown-zone 400 win in all five. The 24-file `M5-1/partial-known-candidate-d9a9ef9a` packet has manifest `89b8f9ccf92fa7ba89d7c61b5ad1395eaa146ffc5a2829c6e423207935d60c6e`. Its `matrix/proof.json` and individual bodies identify each case, and `owner-requests.jsonl` preserves the two original Owner requests.

## Supplemental stock probes

The separate rewrite partial-tuple packet at `ea7d08a9` has 18 verified members and manifest `3c92dae6e41c05880ffae19f8d79024e8c9b8cdcbd0afed420a6db346813ab3e`. The 100-member integrated packet `M5-1/integrated-stock-e47cd7a8` has manifest `15e85e243e189324ae086a09982c6d9e5f0247c5a679a484df648799e2ffeb36`. Against the candidate packet, all 15 partial-tuple cases matched in query, status, media and stable body fields. All 13 non-success precedence cases outside the approved spill matched as well. The raw packets retain every response clock.

The following ids came from each build’s four public Create responses. Each `/views/today` request returned 200 and echoed the exact clock. The table preserves the Overdue array order from each raw response. The ruling compares membership at the two extreme clocks.

| Stock build | Request clock and zone | Overdue Task ids, in wire order |
| --- | --- | --- |
| candidate | `0000-01-01T00:30:00Z` in `America/New_York` | `102715ed-2a20-436c-ae4f-8d32babf227e` (early-date), `8362b2cd-15bb-4e15-96ae-fa0663cc9016` (after-max) |
| candidate | `9999-12-31T23:30:00.123456Z` in `Pacific/Kiritimati` | `102715ed-2a20-436c-ae4f-8d32babf227e` (early-date) |
| rewrite | `0000-01-01T00:30:00Z` in `America/New_York` | `[]` |
| rewrite | `9999-12-31T23:30:00.123456Z` in `Pacific/Kiritimati` | `438d078e-aea9-42ed-85d5-cdd0a845af19` (early-date), `918d3abb-1efa-41fe-ab68-a19b7955c299` (ordinary), `cb4c9875-1d15-4a1e-91da-4e864a55abd9` (before-min) |

These supplemental probes preserve exact membership and validation precedence for the later differential Scenarios. Ledger credit above comes from the two ordinary stock pairs.
