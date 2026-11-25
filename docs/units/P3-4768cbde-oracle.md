# P3 4768cbde — Seeded HTTP Oracle (`http-m51-catalog-views-ordinary` & `http-m55-dependencies`)

Re-verified on SURFACES Wave 7 Final (`surfaces/wave7-staging@0168f46d`, including `origin/main@ef20f1f4` with PLATFORM Offer 8 compiled `m55-dependencies-seed`).

## Tested Artifacts

- **Candidate 15 retained build (`d9a9ef9a8f7f1c49ba309025d33016471389669f`):**
  - `cli` sha256: `fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3`
  - `server` sha256: `e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1`
  - Contract hash: `4c932cfc8b3dea7c53565e421b9f0c583c3b43e064d69b6034b76cfdde5cc0bc`
- **Rewrite Wave 7 build (`0168f46dea936eaea2840f620f857ad00f761643`):**
  - `cli` (`todo`) sha256: `9152f6ef5ab2a9ba4e116333fb32badfefe2eb0a09b5b7e505f0b780a42194bf`
  - `server` (`todo-server`) sha256: `11c03576c24f09200eb852c0ae68c3273352716f46722b89eb0b761310896ce8`
  - `engine` (`libtodo-sqlite3.dylib`) sha256: `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`
  - `m55-dependencies-seed`: compiled beside `libtodo-sqlite3.dylib` via `scripts/compile.ts` from `apps/server/test/fixtures/m55-dependencies-seed.ts`
  - Contract hash: `1dd4e89fdbdf48d63c326a53595c33335cf73fe63d5ef036244b21f479c2dd3c` (`major: 1`)

## Oracle Verdicts

| Scenario | Steps (c15 / rw) | Verdict | Diffs | Unwitnessed | Result SHA-256 |
| --- | --- | --- | --- | --- | --- |
| `http-m51-catalog-views-ordinary` | `6 / 6` passed | `matched` | `capture: 3, ledger: 18, binding: 12` | `0` | `10c82b0175ea07a8a415b6023bcd90a924280977580d4156bfc533a13c2c442a` |
| `http-m55-dependencies` | `26 / 26` passed | `matched` | `normalization: 21, ledger: 62, capture: 9, binding: 10` | `0` | `614de7be0d7775a8bd74709b3341a4e6bce4c2ea8c164dedb25c87d89837c723` |

## Seeding & Security Checks

- `http-m51-catalog-views-ordinary`: SQLite v7 (`candidate`) and v10 (`rewrite`) pre-seeded `catalog_views` stamps (`seq 9` boundary, `ordinary-writer` & `ordinary-read` bearers) matched across all 6 scenario steps.
- `http-m55-dependencies`: `m55-dependencies-seed` emitted clean receipt (`fixture: "m55-dependencies"`, `lastSeq: 8`, `generation: "initial"`, `tasks: 6`) over `--passphrase-stdin` with `0` stderr, `0` passphrase/credential leaks in receipt JSON, `seq 13` boundary verified, and deleted Task `60000000-0000-4000-8000-000000000006` returning `404`.
- Isolation & host hygiene: both runs passed `preflight-controls` (`reserved port EPERM`, `external EPERM`, `ephemeral connected`, `protected marker path resolution EPERM`) and drained all spawned scratch process groups cleanly (`remaining: 0, unreaped: 0`).
