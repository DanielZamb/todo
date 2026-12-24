# M9: CPU spikes and speed on a Mac in ordinary use (2026-12-24)

The owner asked for numbers from a Mac in use instead of a quiet one, and for the cause of the server's CPU spikes with the window open. Covers `9995e1ae`, `f3c93e6d` and `3bca7668`, and rechecks `c0a9ebb5`.

- **Before** is `279132d1`. **After** is `03cf3fb5` on `feat/m9-mac-perf-and-cpu-audit`. The server and CLI were measured at `6050e812`; only the window and the benchmark changed after it.
- **C15** is Candidate 15, compiled from `d9a9ef9a8f7f1c49ba309025d33016471389669f`.
- CPU is a share of one core, taken from the processes' cumulative CPU time. The peak is the busiest second. Memory is the largest resident size seen.

## Results

- **The CPU spikes were the server's own bookkeeping, and they are fixed.** With the window open and idle at 480 Tasks the server falls from 6.2% to 0.4%. With Diagnostics open it falls from 34.4% to 2.2%. During a burst of use it falls from a full core to about 4%, and it no longer stays at 47% afterwards.
- **All 32 Wave 1 interactions meet their budgets** on both fixtures (20 ms median, 300 ms p99). Before, Save Series missed on `ordinary` (21.9 ms) and the Dependency toggle on `large` (21.1 ms). Those two sit close enough to 20 ms that the old build passed both in an earlier run.
- **One case outside Wave 1 does not reliably meet 20 ms.** A Dependency toggle with nothing searched for went from 34.0 to 23.3 ms on `ordinary` and from 30.9 to 19.3 ms on `large`.
- **The Rewrite uses far less CPU than C15 and answers HTTP faster in every operation.** Under the same 25 requests a second it uses 10.9% of a core and C15 66.5%. The CLI is about level for reads, 25% faster for writes, and 13% slower to start.

The owner's running server gets none of this until it is replaced by a build of this branch.

## What to close

| Task | Recommendation | Evidence |
| --- | --- | --- |
| `9995e1ae` Save Series | **Close** | 17.1 ms on `ordinary` and 16.2 ms on `large`, p99 at most 22.4 ms |
| `f3c93e6d` Dependency toggle | **Keep open**, for the unsearched picker only | The Wave 1 toggle passes at 16.4 and 15.7 ms, and `showDependencyDiagram` at 15.4 and 14.0 ms. Unsearched it is 23.3 and 19.3 ms |
| `3bca7668` Performance baseline | **Close** | The C15 comparison below adds the column the Windows baseline could not have |
| `c0a9ebb5` Long Task list | Stays done | `clearSearch` 7.6 and 5.4 ms, `clearFilters` 7.9 and 6.9 ms |

If `f3c93e6d` is meant as the Wave 1 budget alone, it can close too.

## Why the CPU spiked

The server was mostly busy recording itself. The Diagnostics recorder is on by default, and most of what the server did for an open window went through it.

| # | Cause | Effect | Fix |
| --- | --- | --- | --- |
| 1 | For each event, the recorder summed everything it had kept several times over, and two clean-up queries read every event of the run | The cost of one event grew with the recording: 2.1 ms at the limit, now 0.2 ms | Running totals in the recorder's own connection (`packages/profiler/src/recorder/usage.ts`). The file's schema is unchanged |
| 2 | Each Span was its own message, transaction and disk sync. One edit records about 30, or 41 with a window connected | The recorder fell behind in a burst and kept a core busy long after it, which is the "idle after" row below | Spans from the same 100 ms are stored together (`span-batches.ts`), and written out before any read or a normal close |
| 3 | Every connected window's event stream read the database four times a second and recorded about 8 Spans each time, with nothing new | The steady CPU of an open, idle window | An idle stream asks one cheap question and records nothing (`feed.unchanged`, `apps/server/src/feed/`) |
| 4 | The reminder job read and decoded every Task about four times a second | Idle CPU grew with the number of Tasks: 3.8 to 5.7% at 1,500 Tasks, now 0.7 to 0.8% | It looks again only when the database has changed or a reminder is due (`packages/store/src/scheduled/scheduled-work.ts`) |
| 5 | The open Diagnostics window asks for a summary each second, and the query parsed the same JSON many times | 27 ms per summary, now 9 ms | Each value is read out once (`summary.ts`) |
| 6 | A search recorded one Span for every Task field, about 960 at 480 Tasks | 80 ms of CPU per search with recording on against 8 ms with it off; now 9 ms | One Span per search holds the total (`packages/profiler/src/stage-total.ts`) |

The Electron side had no loop to fix. With the window open and idle it uses about 0% CPU. Its one-second poll runs only while Diagnostics is open, and the Task history refreshes once a minute.

What still costs something, and was left alone:

- An edit with a window connected takes about 15 ms of CPU at 480 Tasks, most of it working out the patch for the window.
- Each Diagnostics poll spends 10 to 20 ms on its other queries.

### What behaves differently

- A Span can reach the recording up to 100 ms late. A server killed with `SIGKILL` loses that last 100 ms of Spans. A normal stop does not.
- The recording holds fewer, larger batches, so its batch count is lower than before for the same work.
- A search shows one `search_preparation` Span with the summed time. It comes after `search_evaluation`. M2-5 described one per field, and its test was changed to match.

## Server CPU by phase

A compiled server, 480 Tasks. A stream is one connected window.

| Server phase, 480 Tasks | Before | After | C15 |
| --- | ---: | ---: | ---: |
| idle | 1.2% (peak 3%), 293 MiB | 0.6% (peak 3%), 319 MiB | 24.9% (peak 30.9%), 335 MiB |
| 1 events stream | 21.6% (peak 54%), 301 MiB | 0.8% (peak 1%), 328 MiB | 25.1% (peak 31.9%), 338 MiB |
| 4 events streams | 102.3% (peak 103.9%), 320 MiB | 1.1% (peak 3%), 328 MiB | 23.6% (peak 31.9%), 339 MiB |
| 1 patches stream | 63.2% (peak 101%), 322 MiB | 0.5% (peak 1%), 329 MiB | no such route |
| 4 patches streams | 102% (peak 103%), 325 MiB | 0.9% (peak 3%), 331 MiB | no such route |
| diagnostics polled | 37.2% (peak 102%), 326 MiB | 2.8% (peak 4%), 331 MiB | 41.9% (peak 53.9%), 340 MiB |
| edits, 10 a second | 110.1% (peak 117.1%), 330 MiB | 14.4% (peak 19.7%), 334 MiB | 41.7% (peak 48.9%), 342 MiB |
| idle after the edits | 31.4% (peak 102.7%), 330 MiB | 0.6% (peak 2%), 334 MiB | 25.4% (peak 31.9%), 342 MiB |

`events` is the stream older clients use. `patches` is the one the Electron app uses, which C15 does not have.

## Electron and its server

The production bundle against a compiled server and a scratch database. `ordinary` has 40 Tasks and `large` has 480.

**`ordinary`**

| Phase | Server CPU before | Server CPU after | Electron CPU before | Electron CPU after | Server RSS before / after | Electron RSS before / after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| no window, idle | 0.5% (peak 3%) | 0.5% (peak 3%) | 0% (peak 0%) | 0% (peak 0%) | 278 / 284 | 0 / 0 |
| window open, idle | 3.3% (peak 5%) | 0.4% (peak 1%) | 0% (peak 0%) | 0% (peak 1%) | 315 / 285 | 536 / 536 |
| Diagnostics open | 25.3% (peak 33.9%) | 1.5% (peak 2%) | 1.8% (peak 6%) | 1.8% (peak 6%) | 320 / 287 | 785 / 785 |
| Wave 1 journeys | 101.1% (peak 110.5%) | 4.3% (peak 10%) | 122.7% (peak 142.5%) | 110.7% (peak 135.4%) | 375 / 307 | 1175 / 1249 |
| window open, idle after the journeys | 47.6% (peak 99.9%) | 0.3% (peak 1%) | 1.3% (peak 15%) | 1.4% (peak 27.9%) | 376 / 307 | 851 / 893 |

**`large`**

| Phase | Server CPU before | Server CPU after | Electron CPU before | Electron CPU after | Server RSS before / after | Electron RSS before / after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| no window, idle | 0.7% (peak 2%) | 0.6% (peak 3%) | 0% (peak 0%) | 0% (peak 0%) | 288 / 312 | 0 / 0 |
| window open, idle | 6.2% (peak 9%) | 0.4% (peak 1%) | 0% (peak 1%) | 0% (peak 1%) | 352 / 344 | 542 / 540 |
| Diagnostics open | 34.4% (peak 42.6%) | 2.2% (peak 3%) | 1.9% (peak 7%) | 1.8% (peak 7%) | 358 / 346 | 795 / 793 |
| Wave 1 journeys | 100.7% (peak 105.9%) | 4.1% (peak 10%) | 100.3% (peak 137.9%) | 91.7% (peak 120.6%) | 419 / 360 | 1328 / 1355 |
| window open, idle after the journeys | 47.1% (peak 100.7%) | 0.4% (peak 1%) | 1.5% (peak 17%) | 1.6% (peak 18%) | 419 / 308 | 960 / 965 |

Memory columns are MiB.

## Wave 1 latency

p50 and p99 in milliseconds. Budgets are 20 ms at the median and 300 ms at p99, and the verdict is for the new build. Each run has 1,800 measured samples and none failed, timed out or were lost.

**`ordinary`**

| Journey | Interaction | Samples | Before p50 / p99 | After p50 / p99 | After max | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| view-switch | `I04:viewSwitch` | 150 | 6.3 / 13.4 | 4.8 / 9.7 | 9.7 | PASS |
| search-spotlight | `I06:search` | 50 | 7.1 / 8.5 | 5.3 / 5.7 | 5.7 | PASS |
| search-spotlight | `I07:task.selection.pointer` | 50 | 8.5 / 10.8 | 6.8 / 7.9 | 7.9 | PASS |
| search-spotlight | `I07:closeInspector` | 50 | 7.3 / 8.3 | 5.7 / 6.2 | 6.2 | PASS |
| search-spotlight | `I06:clearSearch` | 50 | 9.4 / 12.6 | 7.6 / 9.0 | 9.0 | PASS |
| quick-add | `I11:openQuickAdd` | 50 | 5.4 / 6.1 | 4.4 / 5.0 | 5.0 | PASS |
| quick-add | `I11:editQuickAdd` | 50 | 3.1 / 3.9 | 2.4 / 2.8 | 2.8 | PASS |
| quick-add | `I11:parseQuickAdd` | 50 | 7.8 / 9.5 | 6.2 / 7.2 | 7.2 | PASS |
| quick-add | `I11:quickAdd` | 50 | 13.6 / 24.0 | 10.3 / 12.5 | 12.5 | PASS |
| filter-modal | `I05:openFilters` | 50 | 5.6 / 6.8 | 4.3 / 5.3 | 5.3 | PASS |
| filter-modal | `I05:tagFilter` | 50 | 6.3 / 7.2 | 5.2 / 5.6 | 5.6 | PASS |
| filter-modal | `I05:applyFilters` | 50 | 15.0 / 17.3 | 11.8 / 13.1 | 13.1 | PASS |
| filter-modal | `I05:clearFilters` | 50 | 10.0 / 13.8 | 7.9 / 9.7 | 9.7 | PASS |
| series-dialog | `I07:task.selection.pointer` | 50 | 11.4 / 13.6 | 8.7 / 9.6 | 9.6 | PASS |
| series-dialog | `I17:openSeries` | 50 | 11.3 / 13.8 | 8.8 / 9.5 | 9.5 | PASS |
| series-dialog | `I17:editRule` | 50 | 9.0 / 13.2 | 6.4 / 9.6 | 9.6 | PASS |
| series-dialog | `I17:saveSeries` | 50 | 21.9 / 24.3 | 17.1 / 20.0 | 20.0 | PASS |
| series-dialog | `I07:closeInspector` | 50 | 11.4 / 12.6 | 8.3 / 9.3 | 9.3 | PASS |
| dependency-dialog | `I07:task.selection.pointer` | 50 | 11.6 / 12.9 | 8.6 / 9.4 | 9.4 | PASS |
| dependency-dialog | `I21:openDependencies` | 50 | 7.1 / 8.3 | 5.2 / 5.5 | 5.5 | PASS |
| dependency-dialog | `I21:openDependencyPicker` | 50 | 7.1 / 8.4 | 5.2 / 5.7 | 5.7 | PASS |
| dependency-dialog | `I21:dependencySearch` | 50 | 7.3 / 9.7 | 5.3 / 6.3 | 6.3 | PASS |
| dependency-dialog | `I21:toggleDependency` | 100 | 19.0 / 24.2 | 16.4 / 19.7 | 19.9 | PASS |
| dependency-dialog | `I21:closeDependencyPicker` | 50 | 13.3 / 15.9 | 9.5 / 11.4 | 11.4 | PASS |
| dependency-dialog | `I07:closeInspector` | 50 | 11.3 / 13.3 | 8.7 / 9.5 | 9.5 | PASS |
| dependency-graph | `I07:task.selection.pointer` | 50 | 11.5 / 13.2 | 8.7 / 9.3 | 9.3 | PASS |
| dependency-graph | `I21:openDependencies` | 50 | 6.9 / 8.0 | 5.2 / 5.7 | 5.7 | PASS |
| dependency-graph | `I23:showDependencyDiagram` | 50 | 15.2 / 23.5 | 15.4 / 16.3 | 16.3 | PASS |
| dependency-graph | `I23:graphSelect` | 50 | 2.0 / 2.5 | 1.5 / 1.7 | 1.7 | PASS |
| dependency-graph | `I23:graphGroup` | 100 | 2.6 / 3.2 | 1.9 / 2.3 | 2.4 | PASS |
| dependency-graph | `I23:closeGraph` | 50 | 8.1 / 10.2 | 6.0 / 6.8 | 6.8 | PASS |
| dependency-graph | `I07:closeInspector` | 50 | 11.2 / 12.7 | 8.3 / 8.8 | 8.8 | PASS |

**`large`**

| Journey | Interaction | Samples | Before p50 / p99 | After p50 / p99 | After max | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| view-switch | `I04:viewSwitch` | 150 | 7.1 / 10.9 | 6.1 / 7.6 | 7.6 | PASS |
| search-spotlight | `I06:search` | 50 | 8.1 / 10.8 | 7.2 / 7.8 | 7.8 | PASS |
| search-spotlight | `I07:task.selection.pointer` | 50 | 7.8 / 12.3 | 7.4 / 8.7 | 8.7 | PASS |
| search-spotlight | `I07:closeInspector` | 50 | 6.9 / 9.9 | 6.0 / 6.6 | 6.6 | PASS |
| search-spotlight | `I06:clearSearch` | 50 | 6.2 / 8.2 | 5.4 / 5.9 | 5.9 | PASS |
| quick-add | `I11:openQuickAdd` | 50 | 5.0 / 6.7 | 4.2 / 4.7 | 4.7 | PASS |
| quick-add | `I11:editQuickAdd` | 50 | 2.9 / 3.7 | 2.4 / 2.7 | 2.7 | PASS |
| quick-add | `I11:parseQuickAdd` | 50 | 6.8 / 9.0 | 5.9 / 6.9 | 6.9 | PASS |
| quick-add | `I11:quickAdd` | 50 | 14.4 / 17.5 | 12.4 / 13.5 | 13.5 | PASS |
| filter-modal | `I05:openFilters` | 50 | 4.8 / 6.3 | 4.2 / 4.8 | 4.8 | PASS |
| filter-modal | `I05:tagFilter` | 50 | 6.1 / 7.6 | 5.6 / 6.0 | 6.0 | PASS |
| filter-modal | `I05:applyFilters` | 50 | 14.9 / 18.3 | 12.8 / 13.7 | 13.7 | PASS |
| filter-modal | `I05:clearFilters` | 50 | 8.6 / 10.2 | 6.9 / 7.4 | 7.4 | PASS |
| series-dialog | `I07:task.selection.pointer` | 50 | 9.5 / 11.8 | 8.1 / 10.0 | 10.0 | PASS |
| series-dialog | `I17:openSeries` | 50 | 9.6 / 11.5 | 8.4 / 9.4 | 9.4 | PASS |
| series-dialog | `I17:editRule` | 50 | 7.3 / 11.2 | 6.0 / 8.8 | 8.8 | PASS |
| series-dialog | `I17:saveSeries` | 50 | 18.6 / 23.6 | 16.2 / 22.4 | 22.4 | PASS |
| series-dialog | `I07:closeInspector` | 50 | 9.0 / 10.8 | 7.6 / 8.1 | 8.1 | PASS |
| dependency-dialog | `I07:task.selection.pointer` | 50 | 9.4 / 11.5 | 8.0 / 8.8 | 8.8 | PASS |
| dependency-dialog | `I21:openDependencies` | 50 | 5.3 / 6.6 | 4.7 / 5.1 | 5.1 | PASS |
| dependency-dialog | `I21:openDependencyPicker` | 50 | 5.5 / 6.9 | 4.6 / 5.3 | 5.3 | PASS |
| dependency-dialog | `I21:dependencySearch` | 50 | 8.0 / 11.2 | 6.4 / 6.9 | 6.9 | PASS |
| dependency-dialog | `I21:toggleDependency` | 100 | 21.1 / 26.6 | 15.7 / 17.2 | 19.5 | PASS |
| dependency-dialog | `I21:closeDependencyPicker` | 50 | 9.9 / 13.8 | 8.4 / 10.4 | 10.4 | PASS |
| dependency-dialog | `I07:closeInspector` | 50 | 9.3 / 12.3 | 7.7 / 8.8 | 8.8 | PASS |
| dependency-graph | `I07:task.selection.pointer` | 50 | 9.6 / 12.6 | 8.0 / 8.6 | 8.6 | PASS |
| dependency-graph | `I21:openDependencies` | 50 | 5.4 / 7.9 | 4.7 / 5.4 | 5.4 | PASS |
| dependency-graph | `I23:showDependencyDiagram` | 50 | 13.5 / 21.6 | 14.0 / 19.7 | 19.7 | PASS |
| dependency-graph | `I23:graphSelect` | 50 | 1.9 / 2.5 | 1.6 / 1.8 | 1.8 | PASS |
| dependency-graph | `I23:graphGroup` | 100 | 2.6 / 3.5 | 2.1 / 2.6 | 2.7 | PASS |
| dependency-graph | `I23:closeGraph` | 50 | 6.0 / 8.7 | 5.1 / 5.8 | 5.8 | PASS |
| dependency-graph | `I07:closeInspector` | 50 | 8.8 / 12.2 | 7.3 / 8.0 | 8.0 | PASS |

### The Dependency picker before a search

`f3c93e6d` was about the picker listing every Task. Wave 1 types a search first, so this was measured separately, with 25 samples a run and 50 for the toggle. p50 / p99 in milliseconds.

| Interaction | `ordinary` before | `ordinary` after | `large` before | `large` after |
| --- | ---: | ---: | ---: | ---: |
| `I07:task.selection.pointer` | 10.1 / 15.2 | 9.2 / 11.8 | 9.0 / 14.3 | 8.2 / 8.6 |
| `I21:openDependencies` | 5.9 / 8.8 | 5.3 / 7.1 | 5.1 / 7.5 | 4.8 / 5.1 |
| `I21:openDependencyPicker` | 6.1 / 9.0 | 5.3 / 6.9 | 5.0 / 8.0 | 4.6 / 4.9 |
| `I21:toggleDependency` | 34.0 / 47.4 | 23.3 / 37.0 | 30.9 / 45.0 | 19.3 / 29.6 |
| `I21:closeDependencyPicker` | 15.6 / 21.1 | 10.6 / 14.0 | 12.9 / 18.8 | 8.8 / 10.5 |
| `I07:closeInspector` | 11.0 / 15.3 | 9.3 / 11.9 | 8.7 / 13.1 | 8.1 / 9.5 |

A toggle holds every row and then frees it, so its cost follows the number of rows drawn. The picker drew 60 and showed about 17. It now starts with enough to fill the window and still takes 60 more on scroll (`apps/electron/src/tasks/growing-list.ts`). In runs that alternated the builds on `large`, the toggle went from 33.4 and 31.1 ms to 22.8 and 22.6 ms.

A CPU profile of what is left shows no single large cost. It is React's two commits, one layout of the page behind the dialog, and rows changing place in the Task list. A taller window draws more rows, so it will be slower than these numbers. So will a list that has been scrolled.

## Candidate 15 against the Rewrite (`3bca7668`)

Both servers ran at once on databases with the same 480 Tasks, and samples alternated between them. CLI times include starting the process.

| CLI operation | C15 p50 / p95 | Rewrite p50 / p95 | Rewrite ÷ C15 |
| --- | ---: | ---: | ---: |
| `--version` | 90.5 / 93.6 | 102.4 / 107.2 | 1.13 |
| `list` | 148.7 / 264.9 | 157.0 / 161.9 | 1.06 |
| `search (list --text)` | 156.7 / 263.2 | 154.8 / 173.7 | 0.99 |
| `add` | 181.0 / 276.2 | 137.1 / 245.3 | 0.76 |
| `edit` | 190.6 / 365.6 | 143.4 / 155.4 | 0.75 |
| `graph` | 135.7 / 283.2 | 126.6 / 130.8 | 0.93 |
| `import (50 Tasks)` | 2806.0 / 3622.2 | 186.3 / 234.4 | 0.07 |
| `catalog` | 199.2 / 433.9 | 173.1 / 203.1 | 0.87 |
| `diagnostics` | 327.9 / 477.8 | 156.0 / 183.7 | 0.48 |

| HTTP operation | C15 p50 / p95 | Rewrite p50 / p95 | Rewrite ÷ C15 |
| --- | ---: | ---: | ---: |
| `list` | 6.7 / 7.7 | 3.8 / 4.5 | 0.57 |
| `search (?text=)` | 8.2 / 10.0 | 3.2 / 4.1 | 0.39 |
| `show` | 3.7 / 5.1 | 0.7 / 1.1 | 0.19 |
| `add` | 18.0 / 20.3 | 1.8 / 2.2 | 0.10 |
| `edit` | 21.1 / 21.9 | 1.5 / 1.8 | 0.07 |
| `graph` | 3.9 / 5.0 | 1.8 / 2.8 | 0.47 |
| `import (50 Tasks)` | 5287.0 / 6955.0 | 67.7 / 79.5 | 0.01 |
| `catalog` | 10.8 / 11.8 | 3.9 / 4.6 | 0.36 |
| `diagnostics` | 426.6 / 898.1 | 33.6 / 37.5 | 0.08 |

| Phase, both servers at once | C15 | Rewrite |
| --- | ---: | ---: |
| idle | 13.5% (peak 16%), 249 MiB | 0.7% (peak 2%), 337 MiB |
| loaded: 25 requests a second | 66.5% (peak 89.7%), 551 MiB | 10.9% (peak 14%), 402 MiB |
| idle after | 31% (peak 44.9%), 551 MiB | 0.6% (peak 4%), 402 MiB |

- C15 starts faster: its CLI prints `--version` in 90 ms against 102 ms.
- C15's CPU at rest is 13.5% here and 24.9% in the phase table above. The two are separate runs, and the reason for the difference was not looked into.
- C15's own window was not measured. The Electron figures here are the Rewrite before and after.

## How it was measured

- Apple M4, 10 cores, 24 GiB, macOS 27.2.1. Nothing was closed or paused, and another app held one core at 100% throughout.
- The quiet check in `harness/scripts/electron/m4-9/interval.ts` is unchanged. These runs use their own runner and record the machine's load instead.
- Every server and window ran in a scratch home. The owner's server and database were not read or signalled.
- The Electron runs were made one after another within 20 minutes. The first `ordinary` run of the new build ended early because its window was closed in the middle of typing, without a crash report. It was run again, and none of its samples are used.
- Medians moved by up to 4 ms between runs of the same build, so smaller differences mean little. In shorter runs of builds from this branch, the Wave 1 toggle reached 20.2 ms.
- The window opened without focus and could be covered by other windows, so Chromium was told not to slow covered windows, and the GPU was off. Real windows may paint at different speeds.

| Run | UTC | Load averages at the start | At the end |
| --- | --- | ---: | ---: |
| Electron `ordinary`, before | 21:32–21:35 | 2.97 / 3.14 / 3.35 | 4.36 / 3.58 / 3.47 |
| Electron `ordinary`, after | 21:45–21:47 | 3.69 / 3.69 / 3.51 | 2.86 / 3.27 / 3.36 |
| Electron `large`, before | 21:40–21:44 | 4.07 / 3.44 / 3.4 | 4.39 / 3.81 / 3.55 |
| Electron `large`, after | 21:37–21:40 | 3.27 / 3.38 / 3.4 | 3.12 / 3.25 / 3.33 |
| Server CPU by phase | 20:57–21:01 | 3.33 / 5.23 / 5.42 | 2.5 / 3.5 / 4.56 |
| C15 comparison | 21:01–21:08 | 2.5 / 3.5 / 4.56 | 3.57 / 3.48 / 4.14 |

To repeat, with `<bin>` holding `todo-server`, `todo` and the SQLite library, and `<dist>` a built `apps/electron/dist`:

```sh
bun harness/scripts/electron/m5-9/normal-load.ts <electron> <bin> <dist> <evidence> ordinary|large 2 25 20
bun harness/scripts/normal-load/server-cpu.ts <report.json> 480 3 10 <name>=<bin>...
bun harness/scripts/normal-load/compare-c15.ts <report.json> 480 15 40 <c15 bin> <rewrite bin>
```

## Checks

The parts of `pnpm check` were run separately, with a scratch `HOME`.

- Biome, `check-structure`, `openapi:check` and the type checks pass.
- All workspace tests pass except two, which cannot pass under a scratch `HOME`: `guard-tools.test.ts` ("guards the account's home") and `managed-server-ports.test.ts` ("reads the account's home from the system"). Both compare the account's real home with one that Bun reads from `$HOME`. This branch changes neither them nor the code they test. **They still need a run under the owner's normal `HOME`.**
- `cli-parity-fixes.test.ts` ran past its 5-second limit when every suite ran at once. The whole CLI suite passes by itself.
- The packaged fixtures for the store, profiler and server were compiled and run too. Two tests failed in that run and pass now: the manifest check, after `normal-load.test.ts` was added to it, and a storage test that timed out on its first launch.
