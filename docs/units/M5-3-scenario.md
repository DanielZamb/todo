# Quick add HTTP comparison

## Stock comparison

The canonical Scenario is [http-m53-quick-add.json](../../harness/scenarios/http-m53-quick-add.json). It ran from harness commit `bcdd54a4c86bc7ce67f307177cf58c7a7f98c87b`. Its 10,067 bytes have SHA-256 `f4aa35c5c1815b1635897b866e4205e6f6c4f203e4ff38df918b5275e4b8cca6`.

Each build initialized independent default and foreign Profiles. The Owner issued a read-only Token scoped to the default Profile. The nine requests bracketed the parse calls with two empty Task Lists. The Bogotá draft returned its title, due date, scheduled instant with time zone, priority, Project and deduplicated Tag. Metadata-only and whitespace-only text returned 422. The empty string returned the payload-decode 400 even without a credential. A valid request against the foreign Profile returned 403, and a valid request without a bearer returned 401.

| Stock identity | Candidate 15 | Rewrite |
| --- | --- | --- |
| Source | `d9a9ef9a8f7f1c49ba309025d33016471389669f` | `c48b2c598416ab9032f385e398a8e4991ebfc089` |
| Server SHA-256 | `aee1fa4f07bc4c0a45f56b0e7f4fb363ae75df4be54e1ccf31a37c70fc18ce04` | `705881e95c761544aa2776217e1634df414344fd1150881cb86a8a6e16828245` |
| CLI SHA-256 | `1b58dbb9f6ecdf983cb1f302fd205e8820373889abeea7c3be3827f5db3544d4` | `6cf685c1ab7b47e730780f30feacee926d29b1be862acc91eef8b7b83ffc42c9` |

L2 SURFACES verified the 22-entry archive and compared all 36 raw responses with their stock observations. Replaying each pair reproduced the full Oracle result. Both matched nine of nine steps on each build with nine contract-major header witnesses, no normalizations and zero unwitnessed differences. The pair logs distinguish the four homes and the four released listeners. Both combined results have SHA-256 `67c162020d77ef59e410b3d1fcda88fb492d6635ffe407b3e8a60e17ad94f513`. The manifest for `M5-3/stock-c48b2c59-bcdd54a4` has SHA-256 `785799176e976ec91e070387e9926584c3486ee08986dc40060e191412f59d53`.

The four listeners used ports 55171, 55175, 55187 and 55191. After the checked cleanup, SURFACES verified all four home paths were absent.

These comparisons supply the green assignment for `http.operation.reads.quickadd`. Separate inspection of both pairs’ served documents found the candidate’s 409 `latest` and 422 `details.blockers[]` and `details.done_dependents[]` declarations. The rewrite omits 409 and declares a plain InvalidTask at 422. This records the document evidence for those three paths. The candidate document SHA-256 is `7e7797d562a0278475a0ff97ac3e7ec3b368cd5c0203faedd8739bf2cac8b885`, and the rewrite document SHA-256 is `e4970299b5bc2fe8d542ccfb69ac94ee25816a368ba9cbfebbe296253c631e20`.

## Response timing

The [shared witness specification](../../harness/ledger/witness-specs.ts) applies ADR-0009 to the raw response header of each build. The proof establishes the request’s actual authority independently of the status or bearer label. A verified Owner Session can receive measured phases at any status. The header requires a handler duration and can include other observed phase durations. A Token, a denied credential and an anonymous request must each receive no timing header. Durations and measured phases belong to that request. The nine scoped and anonymous Scenario responses on every build all omitted the header.

An independent authority and transport packet supplied owner 200 and 422 and a deleted-Profile 404. Candidate 15 omitted timing on the verified Owner’s deleted-Profile response. The rewrite included handler and authentication timing. The scoped and denied cases in that packet passed the same check. This difference is covered by [ADR-0009](../adr/0009-profiler-first-class.md).

The focused Ledger suite covers authority, status, header absence, required handler phase, unique documented phase names and finite nonnegative durations with up to three decimal places. Seven isolated source rule removals each failed its assertion. The native packet manifest SHA-256 is `98b61dffc352112222dadaadbea60fdbfda1e9534e202fddf100b5cb624430d2`.
