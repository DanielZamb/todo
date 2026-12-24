# M9 Mac harness · 2026-12-24

## Refusal rows · 5215ca02

Captured candidate 15 expectations from a live build of `d9a9ef9a8f7f1c49ba309025d33016471389669f`. Ran the differential Oracle against the compiled rewrite at `a044e602615b5e2b182b2fc5ae5ca6d848f7f431` in separate scratch sessions. All 417 steps passed on each build. No missing rows, unjudged refusals, unexpected differences or unwitnessed rulings remained.

| Scenario | Verdict | Steps per build | Candidate 15 rows | Rewrite rows |
| --- | --- | ---: | ---: | ---: |
| http-m61-attachments | matched | 68 | 7 | 7 |
| http-m62-import | matched | 90 | 2 | 2 |
| http-m63-transfer | matched | 54 | 3 | 3 |
| http-m65-delete | matched | 48 | 1 then 5 | 1 then 4 |
| cli-m63-transfer | matched | 111 | 4 | 4 |
| cli-rm-force | matched | 46 | 2 | 2 |

Delete reads before Restore and again at the end because Restore replaces the audit history. The refusal-row rule accounts for differences in attachments, delete and CLI transfer. For `force-missing-profile`, both builds authorize the Owner and find no Profile. Its `absent` annotation distinguishes that lookup from a scope denial.

The Oracle required witness specifications for two existing Ledger rulings. Five import applies require a rewrite UUIDv4 at `/body/snapshot_id` and absence on candidate 15. Three CLI errors pin the exact login messages on both builds. No Ledger data changed.

## Server restart · eedfb9d5

The HTTP Driver accepts `{"kind":"m63-restart"}`. It drains clients, closes streams, stops the owned group, checks group and listener release with `ps` and `lsof`, then starts a sandboxed server on port 0 with the same database. Health and ownership checks precede publication of the new endpoint.

The live proof in `harness/scripts/m63-restart.ts` passed on candidate 15 (64667 → 64678) and the rewrite (64691 → 64702). Each new server returned the pre-restart Task over HTTP (200) and CLI (exit 0). CLI diagnostics matched the new server's HTTP run ID and a new SSE stream delivered `ready`. The old stream stopped and both generations released their groups and listeners.

## Verification

`bun scripts/packaged/suite.ts check --root .` passed (76 files, 66 variables, 47 builds). `pnpm check` passed Biome, structure, OpenAPI and typechecking. The workspace tests had 4,812 passes, 396 skips and one failure. The harness had 1,537 passes and 16 skips.

The failure is in `apps/electron/test/managed-server-ports.test.ts:137`. Under Bun, `userInfo().homedir` follows scratch HOME while the Electron implementation queries the macOS account. All 18 tests in that file passed under Node with the same scratch environment. The packaged isolation profile also renders a different checksum with Bun's scratch HOME. No application files or isolation checks were changed.
