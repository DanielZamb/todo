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

Both reads use a fixed UTC clock of `2026-06-01T12:00:00Z`. Catalog requests use `view=today` and `tasks=matching`. The fixed visible Profile tuple and schema version yield stamp `173f94c6b17886fcf7755bf94ba804375d6eeddb7dea97d5eb0d1a8609b0bb2f`. Generated Task ids and instants bind from the first request. Normalization is empty.

Six contract-header witnesses and twelve Version-field witnesses cover the four exact Task locations. On the Today view, each Version witness checks the Task at its own indexed pointer. Array lengths independently assert membership even when both builds return the same unwanted extra Task. Input bindings with `format: "decimal"` can carry a safe nonnegative numeric Catalog position sequence into a Catalog `known_seq` query. The HTTP driver still receives regular string query parameters. All other output fields participate in the structural comparison.

The local packet `M5-1/ordinary-overlap-first-c15-and-draft` contains 48 files. Its manifest is `e54c2095c3f463a463d33482759ab054c38c5b1c5a61110a36bd05d072d920eb`. A protected replay of the candidate and provisional rewrite response bytes completed six requests on each side with 18 witnesses and zero unexplained differences. Twelve changed responses failed, including duplicate membership on both builds, an incorrect Version only on the second Today copy, swapped Tag order, foreign data and an extra key on the unchanged response. The release census found both process groups empty and the scratch root gone. The focused run passed all 35 cases. All 15 source-rule removals failed at their selected assertion or registry check, with source SHA-256 and exit codes recorded in `m51-reviewed-mutants.log`. Earlier collectors expected a different assertion class and exited 1. The final collector exited 0. The two compiled stock comparisons remain with PLATFORM. Ledger assignments await those results.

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
