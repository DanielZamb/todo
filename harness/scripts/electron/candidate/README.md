# Candidate 15 host and parity arms

The one tracked way to run candidate 15 (`d9a9ef9a`, the parity target) next to the rewrite, with the same
Driver and the same journeys. It replaces any private copy of these scripts. No path in this folder is a
machine path: every location is an argument.

| File | What it is |
| --- | --- |
| `host-overlay.patch` | The tracked overlay on candidate 15: guarded host entry, file-only preload, blank-first loader and the policy fetch. SHA-256 `1b14f6e4753ad49a384f124eaf109cc7165a7286fb4258d0ac2ff6f41ef4a232`. `harness/scripts/electron/prepare-host.ts` generates the same bytes. |
| `build.sh` | `clone` (detached clone at the pin, frozen offline scriptless install, Electron 44.9.3 unpacked and hash-checked) and `build` (apply the overlay, build preload, renderer, graph browser and `write-host.mjs`). |
| `launch-order.ts` | `readReceipts` and `assertGuardedLoad`: the variant B launch order (about:blank first, guard acknowledged before the first application navigation, debugger commands bounded, no process-gone). Reusable by any host run. |
| `journeys.ts` | The journeys as Scenario steps for both builds: `search`, `complete`, `series-create`, `series-save`, `series-skip`, `conflict`; the sign-in steps; the CLI seeds. A journey that needs the world to change between two Driver steps is a list of segments (Driver steps, or one public CLI call the supervisor runs: `conflict` retitles the Task through the CLI between the person's edit and their Save). A control the Driver cannot reach on a build (select, spinbutton, gridcell) has no step; it is a row in `docs/units/M5-7.md`, never a silent skip. |
| `journey-client.ts` | Drives one window by role and name through the Driver after the supervisor's go-ahead. Candidate 15 row buttons are found by their title. |
| `supervisor.ts` | One arm: one build, one journey, fresh Profile, database and port-0 server, §5 controls, A.6 watch, one non-showing Electron. Seeds and reads back through the public CLI into `projection.json`. |
| `projection.ts`, `compare.ts` | The Task and History projection, with volatile fields (ids, times, versions) captured and the literal expected projection per journey; `compareArms` compares two arms. |
| `cli-requests.ts` | The client's requests for a public CLI call and the supervisor's answers: the client prints `cli-request` on stdout, the supervisor runs the call where the Store is and writes `cli-done <n>` to the client's stdin. |
| `watch.ts`, `census.ts`, `receipt.ts`, `editor-wait.ts` | The A.6 log watch, the lease census (lsof 14310, group stops, front app), the receipt reader and the editor wait. |

## Use

```sh
sh harness/scripts/electron/candidate/build.sh clone <repo root> <c15 source repo> <build dir> <electron zip> <SHASUMS256.txt>
sh harness/scripts/electron/candidate/build.sh build <repo root> <build dir>
bun harness/scripts/electron/candidate/supervisor.ts <candidate|rewrite> <repo root> <build dir> <output dir> <retained dir> <journey> > <evidence dir>/<run>.log
bun harness/scripts/electron/candidate/census.ts <evidence dir> <run>
```

`<build dir>` is a fresh folder under the user temp folder, so `sh scripts/remove-scratch.sh <dir> <prefix>` can
remove it. The supervisor's stdout is the run log (one JSON object per line); the launcher saves it as
`<evidence dir>/<run>.log` and `census.ts` reads it after the arm: every recorded process group empty, every scratch
root gone, nothing listening on 14310 (or on any port the arm opened), no future Todo HOME, the frontmost app unchanged.
The machine does not have to be idle (the five-minute rule is M4-9's timing intervals); the idle time is recorded only. Every native interval needs the L2's grant and the 14310 lease; the supervisor stops on the first
failure and says whether the caller or the product failed.
