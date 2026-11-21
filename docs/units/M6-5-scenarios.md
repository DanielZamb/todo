# M6-5 Profile list Scenario

## Stock comparison

Two runs of `m6-5-profile-list` matched on compiled candidate 15 and the rewrite. Each build answered six authorized requests with 200 and a known revoked Token with 401. SURFACES compared the seven raw bodies, statuses, media types and contract-major headers from each of the four servers with the Scenario and their Oracle observations. Each comparison had seven ruled header differences, one per response, and zero unexplained differences. [Scenario](../../harness/scenarios/m6-5-profile-list.json)

| Caller and request | Observed result |
| --- | --- |
| Owner Session, default, and unscoped Token, explicit `false` | Both returned Profile ids in the natural order `accent`, `team-2a`, `team-2b`, `team-10`, `zed`. Every summary included its visible Task count and omitted `projects`. |
| Owner Session, `include_projects=true` | The directory ordered the ids `team-10`, `team-2a`, `team-2b`, `zed`, `accent`. Each Profile had its own ordered Project array, including an empty array when appropriate. |
| Scoped read Token, both modes | Only `team-2a` was visible. Its open, Inbox and visible Task counts were 3, 1 and 6. Its directory listed four Projects. |
| Scoped read-write Token, directory | Only `team-2b` was visible. It shared the display name “Team 2” with `team-2a` and had its own single Project. |
| Known revoked Token after its Profile was deleted | The exact JSON failure had `_tag: Unauthorized`, `message: revoked`, `exit_code: 3`, and `exit_meaning: not found or auth missing`. |

The setup used fixed public ids and timestamps in four separate scratch homes. The Scenario compared complete bodies and normalized no values. Its controlled sensitivity check rejected a reordered directory, a leaked Profile, a wrong count, an unexpected Projects array and a changed revocation message in five independent runs.

| Evidence | Identity |
| --- | --- |
| Canonical Scenario at `c3473a57fda7f6368888029ceb3355164f76de28` | SHA-256 `9ae7db772b58562a83ebaaba011987f9786171b3d6eef8d694bf0b4e82c23a9d` |
| Harness source | Git tree `c7731d0d1f5df24fde00df916ed593dcd6125260` under `harness/src` |
| Candidate 15 server from `d9a9ef9a8f7f1c49ba309025d33016471389669f` | SHA-256 `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1` |
| Rewrite server from `2bec90ef6ef34739b8830f3dc1db8f88c8429121` | SHA-256 `f7ebed206576c378bb170e241b52598a3346c840be80ddf66e3d13b967db2fb6` |
| Oracle result, each run | SHA-256 `35ec7d331f5392adb5e03763b4c5cedec4b7268aadbf94a99271c879a95e4b9c` |
| Private archive `M6-5/stock-2bec90ef` | All 60 manifest entries verified. Manifest SHA-256 `517b3d0ebaa36c427831e4d22260f800c3f8b2254eed1b0698154a32ea7e1968` |

The first pair used ephemeral ports 51172 and 51269, and the second used 51302 and 51313. Both served documents declared `reads.profiles`. Candidate 15 served 54 operations. The rewrite served 16, with document SHA-256 `4e30f99e32ea725859c3eecf19f7af43505dab6f3a734e4cf1db841bb7418a85`.

The stock HTTP results establish parity for `http.operation.reads.profiles`. The general response-header row requires evidence from other operations. Profile lifecycle commands and the Electron switcher have separate acceptance cases.
