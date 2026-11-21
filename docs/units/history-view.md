# Task History view

## Integration review

SURFACES reviewed the corrected event labels, the relative time and its absolute tooltip, and the request and focus handling when the selected Task changes. Candidate 16 uses the sequence as the event key and shows the summary counts in Wide. The independent clean-clone check on `30ff5d9b45443371eab900b4c48d3fdc4a1154f4` passed. All 23 recorded groups had exited, and the clone had been removed.

L3 accepted the Wide and Compact navigation in stock run 64300. The corrected cards passed the stock caller on 50306 and the controlled cases on 50323 and 50324. The scheduled M4-8 stock window supplies the visible capture of Created, Edited and Completed together for final review.

This unit covers Task `fc26f3bd-9638-42dd-bd43-694b8b0fbb61` in the M4
Surfaces spine. It started on main `0bc30e512482513cd43e3e349c5091fe95dcadd2`
and fast-forwarded to the independently gated M5-2 integration
`23021da61f579c580eb1f45a75ab7ec02941c04d` with L2 approval.

## Candidate 16 and the shipped layout

The reference is candidate 16 commit `1a4448eb`. In its
`apps/electron/src/renderer.tsx`, lines 4486–4507 put a named drill row
with a leading icon and trailing chevron in the Compact editor. Lines
4512–4555 render the dedicated History panel after drilling in, including
the loading state. Lines 3860–3873 return from that panel to the editor.
Lines 4587–4605 open the wide History view from the inspector, and lines
2564–2576 replace the planning pane with a History header and Back to
Tasks. Lines 2577–2642 draw counts and the scrollable record. The click
handlers switch views through state. The specified handlers contain no
explicit focus restoration. The related prototype CSS lives in
`apps/electron/src/shell.css:1436` and `:5306`.

The rewrite adopts the Compact **History** drill row and wide **Open
History** button. Both open a separate, scrollable view with the Task
title, full id, Copy, and newest-first records. Wide adds the Changes,
Rejected, and Version summary. Compact **Back to Task** returns to the
editor. Wide **Back to Tasks** restores the planning list and selected
inspector. Entry focuses Back at both widths. Return restores the exact
opener and its focus outline. The Shell stays mounted under `hidden`,
including TaskSearch and the Task editor draft. The view uses ui-sdk
Button, the existing token values, and the shared Task identity control.
The record cards use the delivered History fields and request. Revert
and History detail actions are outside this unit's activation.

## Scope and recovery

`useTaskHistory` owns the renderer view lifetime and starts the existing
public History request for the selected Task, or the exact recovery Task
when a submitted write has an unknown outcome. It aborts and clears the
read on Back or retirement. The desktop Session retains the M4-7
`view.history === request` identity fence and the authorized client-core
Scope check. A previous Scope cannot publish a response. Recovery leaves
the uncertainty message visible and does not redispatch a write.

The same Task editor remains mounted through History. The M5-2 list can
replace its row DOM after a Patch updates the authorized Profile. If an
editor Back occurs after that replacement, Workspace resolves the
connected row by the full Copy Task id name. It prefers the original
group if that group has an enabled match. If the Task is filtered out or
deleted, focus returns to Add task. The resolution happens at Back. The
next refresh cannot claim the focus request. The frozen TaskSearch and
TaskList source were outside the edit.

## Verification inputs and finding history

- The offline frozen workspace install exited 0. The verified cached
  Electron 44.9.3 archive SHA-256 is
  `4af51382278d00291dfcda265eddd9bab6e98cebb09f46aadc8438bf606de162`.
  The executable SHA-256 is
  `113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c`.
- The stock server build from `23021da61f579c580eb1f45a75ab7ec02941c04d`
  exited 0. The server SHA-256 is
  `c017f803d3527c1bb5b5d3e9c49f41357c8e493d10d246e24170a952faf351b0`.
  The Engine SHA-256 is
  `30f339f1b3d751830fb5dc9c56bbf0961e32ae0e3770d32c28ad9367f5bde4ff`.
  The stock seed checks the 24-operation served OpenAPI SHA-256
  `a0f07a4959f1b2d9a68d0a3e58db16de395191b8ebe5f3d8df337b0797f3e005`.
- Stock preparation on port 60136 stopped before Electron. The retained
  M4-7 seed still pinned its earlier 20-operation server. Its current
  pin matches the frozen base's public document. Stock preparation on
  60482 passed wide History and exposed the Task editor Back-focus
  regression through Quick add, Patch, search publication, and Back.
  Caller, native Electron, and supervisor exited 1, 0, and 1 respectively.
- Controlled ports 60838 and 60839 reached the History states, then
  exposed a fixture error during Access Token sign-out. The original
  fixture credential lacked the `tok_` prefix and took the Session
  revocation route. The corrected fixture uses the Access Token format.
  Ports 61515 and 61516 then passed with exits 0, 0, and 0. One submitted
  write closed without a reply, the replacement server saw zero write
  dispatches, and Open History reported `No History entries.`. Back
  closed a held request. The peer attempted a late reply after
  the other Task showed `24 · rejected`. A separate held read closed on
  sign-out and the memory credential cleared.
- Stock preparation on 61767 retained the original Quick add and Back
  assertion and passed keyboard History at both widths, distinct Task
  records, and external Delete retirement. The caller then saw the
  transient unfiltered list during the same-title test, before the new
  query finished. The corrected assertion waits for the literal filtered
  membership. Port 62163 passed the same run with exits 0, 0, and 0.
  The other Task had the same title and a different id. Back focused
  Add task. The prepared control text and focus outline measured 7.67:1
  and 3.89:1 at 1,100 px and 6.86:1 and 3.47:1 at 393 px. Both layouts
  kept 7.2 px control radii and the M4-7 Details geometry.
- The first visible stock run ended at 16:34:15 UTC−05 on port 63393.
  Both History journeys and the external Delete passed. The Details
  caller read before the wide editor mounted after native expansion.
  Caller, native Electron, and supervisor exited 1, 0, and 1. The package
  hash stayed unchanged. All owned groups, the listener, and the scratch
  root cleared. The permanent A.6 classifier retained one exact
  LaunchServices `cas` line, PID and PGID 8492, PPID 1. The entire line is
  in private receipt `visible-stock.log`, SHA-256
  `56d0109684e5522a287250f993ff405c94b414fdb0415778ad360b196724866c`.
  The caller now waits for actual wide layout, clicks the Task once, and
  checks that its editor mounts before reading the Details actions.
  Non-showing port 63813 passed the corrected caller at 16:35:35 UTC−05
  with exits 0, 0, and 0 and a clean watch. The private receipt SHA-256 is
  `c08a8a2419c26ff0c0fe5e4e45d8e5b85a83a45139d6bd3a4a5b7055d5f83eb2`.

The activity before the reserved window used a non-showing test host in
an isolated source copy. The stock calls used the production renderer
and real Tasks seeded through the public server. The controlled fixture
used its own ephemeral service and an app with a fixture-only sign-out
control. It exercises the same desktop Session and History components.

## Visible stock retry for navigation and layout

The production and initial proof commit is
`3d32f4ed058e51cb9c04ed4e4a0d50c42d4e4855`. The visible retry used the
caller-only expansion correction `eccebe1271854882a73048a50083dbec602f583e`.
The package contained the normal main, preload, and renderer plus the
existing scratch driver host. The 19-file manifest SHA-256 was
`e259e28414ff1b32994b88bbfd3a2ce1ddbda8059468dc79c9b6718d04213775`
before and after the run. The renderer entry SHA-256 was
`267eb08a304ddd3d7bb5a0d428e63852e32369e3258fa464144d8e9357ed4fe8`.

The independently initialized scratch database used port 0 and received
port 64300. All five Node controls passed under §5. The Electron launch
used `--no-sandbox --disable-gpu --use-mock-keychain
--remote-debugging-pipe`, the scratch package, and `--scratch`.
The watch used the exact predicate
`process == "SecurityAgent" OR (eventMessage CONTAINS[c] "keychain" AND eventMessage CONTAINS[c] "notification")`.
It stayed armed through the Electron group drain. The secret scan
observed zero matches. The permanent A.6 classifier retained one
LaunchServices `cas` line from PID and PGID 8492, PPID 1, outside the
owned groups. The raw line and process attribution remain in the
private receipt `visible-stock-retry.log`, SHA-256
`ba28b51e72d6ae1383594e6301d6de4dff03a836c6b7de05c466c4fc7e041891`.

Caller, native Electron, and supervisor all exited 0. The run ended at
16:37:15 UTC−05. Owned groups 30715, 30739, 30753, 30756, 30755, and
30720 and supervisor group 30685 had zero live or unreaped members.
The listener and scratch root were absent after exit. The runner
rehashes the runtime, server, and Engine in its finalizer. A separate
read checked the exported PNGs against their recorded SHA-256 values.

| Capture sent for L3 review | SHA-256 |
| --- | --- |
| `history-wide.png` | `12e2a13b8b27dd8dd030c82f8276228f8f0ed2f99ef0f160646fe46227ae23af` |
| `history-compact-entry.png` | `3cd95d8d018abb9810a74495c77e5c0444029d569b256a997cb84ae011974109` |
| `history-compact.png` | `1b41b4d421fe7eb6f068d677139201733cf0e9dd7273d80d371a49416208cc99` |

## Spans and budgets

| Interaction | Input and rendered result | Median and p99 budget |
| --- | --- | --- |
| I15 `openHistory` | Wide Enter or Compact Space to the matching Task record or a failure message | 20 ms and 300 ms |
| I04 `viewSwitch` | Wide Space or Compact Enter on Back to the visible opener and restored focus | 20 ms and 300 ms |

The Electron caller sends the keys through Chromium and verifies the
result from the accessibility tree and rendered DOM. The renderer
records trusted keyboard `ui.input.observed` and `ui.result.committed`
with the same trace id at `layout_complete`. M4-9 owns paired timing and
budget verdicts.

| Visible stock input | Joined Trace | Verified result |
| --- | --- | --- |
| Wide Enter | `591a3ae2-5971-4e60-9ade-1a9e4a18d0eb` | Task A's `8 · committed` card and focused Back to Tasks |
| Wide Space | `19a66b34-6e64-435e-9bb1-004e9adc53fe` | Restored focus on Open History and retained dirty title |
| Compact Space | `31ac7efe-1ea4-4047-b5a2-c612da53ff17` | Task A's `8 · committed` card and focused Back to Task |
| Compact Enter | `5097ac3e-b046-44b0-b70a-630098623f4a` | Restored focus on History and retained both dirty fields |

Both Open History traces include `ipc`, `response_handoff`,
`body_completion`, and `decode` Spans. All four results report
`layout_complete` and `correct: true`.

## Source-isolated rule removals

The stock tests pin the first Task's committed sequence 8 and the second
Task's public records at sequences 4, 13, and 14. The second Task's HTTP
History shows creation at Version 1, edit at Version 2, and rejection with
no accepted Version. The card sequence is 14, 13, and 4. The controlled
fixture pins a separate rejected entry at sequence 24 after cancelling a
held reply for sequence 23. `history-turnover.test.ts` independently holds a response at the
bridge and releases it after the new Task publishes. With the M4-7
request identity removed, the late response changes the Session view.

Every row below is one isolated source change. Each executable renderer
build reached the stated assertion through its ordinary entry point.
The hash names the changed renderer asset, or the source for the
Vitest-only identity check. The per-run receipts also retain source
hashes, process and watch data, and teardown. The isolated artifacts
were released after closure. The mutation batch exited 0 at 16:33:44
UTC−05 with 21 expected red results. `mutants.ndjson` has SHA-256
`899a08ad257eb0f5cc8aa0f0d5920d9d7973a8551dcdee9aedaac1068ed67229`.

| Removed rule | Reached assertion | SHA-256 | Exit |
| --- | --- | --- | ---: |
| Wide opener | Wide renders Open History | `d495657aeafdadcee224167ad2d4c68a306fc934d4d8fabbbeb8bd3deec43923` | 1 |
| Compact drill height | Drill row is at least 46 px | `baa497614788e63ea97c0df5084c5c934679327a0bd82822a840d6c953d5662a` | 1 |
| Hide Shell | Planning and editor absent from accessibility tree | `f16c333cb46e4d72890bef38f55c68aab56ad89454f5c9f6d21ed1ec900eab80` | 1 |
| Entry focus | Wide History Back has focus | `de7cd6ff401e761148b91d9da7e258af6db4241f042cbe4f1b614704a20e714e` | 1 |
| Return focus | Wide restores Open History focus | `2fb3b82ab2bac184c67c8d0fa96cbfe557e34e19294e1d65d76abd9dd4053054` | 1 |
| Editor lifetime | Wide retains dirty title | `df1f00c8a74dfad853ed7fd739744d2e464837df636af1e6fca5f1dae554955a` | 1 |
| Search lifetime | Return retains search text | `c5c122311e1b900275300249589a3d119526ea307d6de9525eca0e5cd8ba720a` | 1 |
| Compact Back | Compact exposes Back to Task | `8779bdd16a098091c968a546c4b2b9a3ea79aba7da2b404c21585161a36398dd` | 1 |
| Newest first | Second Task's three cards in exact order | `82ece50c129d63b439b8e54d7fd8b1c1dd197ed67ef719768e010af0f53b8ef7` | 1 |
| Task retirement | The Task disappears and History closes | `53b7ec129e8fa02d42c2fc7afe16028124deca9336126158ed983282990d70ae` | 1 |
| Replace opener | Back restores the Task row after Quick add | `41369c2d08f39ab7e16ef6ad88300008e097ba27e0149ec9099bb20af0cf08f5` | 1 |
| Match opener by id | Filtered Task returns focus to Add | `d79da663d877c61a5a00de4e4284e0e7177bdacab69ddbfcd22a1596090de8db` | 1 |
| Task id and Copy | History exposes Copy Task id | `2b2038880dc88eb2e4cc450b3e670fd8ba1c2d5adc8af528aa0b6f9e5455a784` | 1 |
| Loading state | Held request shows `Loading History…` | `0157b1eb78ac4a7277eafce7945624f759d6edacf802be8102c086f66117381c` | 1 |
| Empty state | Empty recovery shows `No History entries.` | `adf373607c7122e7c4beaa47d5ca01e7d8d16b38c0519c7fb12cd5f6abfe51ce` | 1 |
| Failed state | Read failure shows `Could not load History.` | `218cf48063bbda9313934af740a264c730448c42c2e82ebeb2665353593c2783` | 1 |
| Back cancellation | Peer counts one closed held read | `b03a05efbedd97e129bfcc8dbc20e280c131580a95947c1009bad5f5e299f73b` | 1 |
| Rejection count | Second Task retains rejected count 1 after late first reply | `661746d7d65e1842f68c5ab67342de7f9571f942a1222a619909b3bd176bee93` | 1 |
| Open layout Span | `openHistory` has a joined layout result | `33c329c535bf6a66fefbed354486b101cbe82317428765860422e68974f63a0e` | 1 |
| Return layout Span | Back `viewSwitch` has a joined layout result | `d04d99fed23abf2b99f4b133e323ed84f0789275b78f83e5455e10a55ea2ae91` | 1 |
| Request identity | Late `draft` does not overwrite `other` | `7bbb537eb99ad1e7ee01f748b6208ab6b10c9cadbc28adbb1037edc7e421bdc0` | 1 |

## Card details from L3 review

L3 accepted the Wide and Compact layout from 64300 and requested the
prototype's card labels, time, and refusal detail. In candidate 16
`1a4448eb`, `apps/electron/src/renderer.tsx:1888` renders `historyLabel`,
relative time, and the full local time in the `<time>` title. Lines
1901–1908 render the refusal explanation and Purge redaction notice.
Line 1891 uses `seq` as the React key, and line 1955 uses it for a Revert
request. The label branches are in `apps/electron/src/history.ts:10–57`.
The refusal and time formatters are at lines 127–178. The minute clock
is in `renderer.tsx:409–416`.

Commit `9f3d73f33b9df2b4744ae8294a276f42a6965f1e` matches those card
details. The two real Tasks still show their own records in the same
order. The rendered output is `Created` for sequence 8 and `Edited`,
`Edited`, and `Created` for 14, 13, and 4. Sequence 14 reads `Rejected
attempt. The task changed before this attempt was saved.`. The proof
checks sequence numbers through `data-seq` and outcome through the
public HTTP rows. The UI omits raw sequence and outcome strings. The
controlled caller advances the presentation clock from `Just now` to
`1 minute ago` and verifies that the late A reply leaves B's label,
refusal, and summary intact. Five focused `@effect/vitest` cases pin
copy provenance, Move and Revert labels, attempted and redacted labels,
refusal strings, and formatted time.

Non-showing stock 50306 ended at 16:44:08 UTC−05. It exercised the
corrected package, including both keyboard returns, focus, draft, and
distinct public History. Non-showing controlled 50323 and 50324 ended at
16:44:10 UTC−05. Both runs had caller, native Electron, and supervisor
exits of 0. Both watches recorded zero matches. The private stock
receipt SHA-256 is
`0b8defb2ec9f2c76f2025774b2a27874921db9148ad8f674e39c393e1242a195`.
The controlled receipt SHA-256 is
`4846fb18b9ef653186b0ce88da76d3addc83612196819dbfb25a41b0224442b4`.
The corrected 19-file stock package manifest is
`fa2a0f41f9071d844d39fda5913166e6d3db9a387620fbe62cc3ec30428ab660`.
Its renderer entry SHA-256 is
`420bd3b2552af8d7985befd02860cb6b36e3f672934fd5c7f0180c8fcef12a28`.
L3 assigned its visible recapture to the next scheduled window.

The isolated card batch exited 0 at 16:45:11 UTC−05. Each row below
failed at the expected assertion with exit 1. Hashes identify changed
source for Vitest and changed renderer bundles for the two Electron
cases. The private receipt `card-mutants.ndjson` has SHA-256
`697bdac9f326b0c510335be3f9001161103dad7ab235e9fcba2f56c167755f3c`.

| Removed rule | SHA-256 | Exit |
| --- | --- | ---: |
| Creation label | `3fd8d28c57eb816408b0df4fdac06b87489bf8be7beba7fd5437e2baa30fcdf6` | 1 |
| Copy provenance | `67d73c37a2f23b801da2a1f9ce934aeaf9070f4cb1c5ac6d2874ce1cb2da8902` | 1 |
| Move with original sequence is a Revert | `5b583fa31879e34a21dc7c09182ed54525bf1f55cc3c16ec22ea517e46402bed` | 1 |
| Rejected card uses the attempted operation's label | `2e23b96c2d574badf23eb1f1469c2d7ad9bfcf367ac6c6ba0fb3c00b998f28be` | 1 |
| Redacted attempt uses the attempted operation's label | `f4e7ad0f94a23977eee4d05bd40fad695879333917a856867ec79b3b81bc456b` | 1 |
| Redacted attempt without attempted kind says Change attempted | `73251126c72b13884cb59838ca6f0aa84156b5af3a3ed52207d0bb07ed462bdc` | 1 |
| Redacted record keeps the original label | `9869aa6cf82d1e75d446d37ece90d2e7d62d734eb6a15f5e47a119d67dbd04e9` | 1 |
| Redaction notice | `96d6dc04129ef106dfb6dbb748a0a1ee10bebbff5c55afee0f2c832d37a84482` | 1 |
| Known rejection explanation | `faf8873f32354e399a5b695a1d26614ee1fef64059f328bf6703b8e54d1351ae` | 1 |
| Generic rejection explanation | `a0ed373187601074047727dba6239fd811c23a68be94dbed6456ddae723aa01b` | 1 |
| Relative past and future time | `3b673b71276596b321297d4d9a95027d2f4789424743b39794f0e4376d7687ca` | 1 |
| Just now | `3656d2564657ee47b467d6a2560a69bf48c0964d160e219740bd4e9a0a238893` | 1 |
| Absolute local tooltip | `724ae44be1222e866d97b42244c45b8affbc95b7a3cafef8576892c6100b4d8b` | 1 |
| Semantic sequence | `33a804f94e42dfd9cb797c79d90b72c53da78449c38fb0e71e1607be6bcf98b0` | 1 |
| Raw sequence and outcome stay out of card text | `02ba7e55bbc7841b704eb6e04356d1caa42adbd11c8c6377f577ee9f10923be7` | 1 |
| Clock tick changes Just now to 1 minute ago | `2d424dd7020d7445014e1d88d1ff72948160097fc7ef767aebc79fff5324ba50` | 1 |

## Handoff

- **Looks right in a capture.** L3 accepted the layout and navigation
  from the Wide and Compact stock captures. The accepted layouts have
  new card copy and metadata in the headless pass. L3 assigned one
  capture of the corrected cards to the next scheduled window.
- **Logic passes.** The protected stock caller used two real Tasks on a
  fresh database. The controlled caller covered a held reply, scope
  replacement, write uncertainty, sign-out, and loading, empty, and
  failed reads. The full locked check exited 0 at 16:45:38 UTC−05 with
  42 Electron tests. All 37 source-isolated removals reached their
  assertions. The worker's final locked receipt SHA-256 is
  `f299930e504b10b13c105f8fcb6cc40594c6195d0448de4ff7d8d3059e2b0223`.
- **Used for real.** The recorded inputs came from the protected caller.
  A hands-on or owner-use pass is still open. M4-9 owns paired timings.

The Workspace owns History navigation, `useTaskHistory` owns the read
lifetime, and the desktop Session retains the authorized request identity.
`HistoryRecord` maps the delivered Operation log entry to visible copy.
The stock findings were a stale row opener, an old fixture contract pin,
and a caller that read during window expansion. The first required the
Workspace fallback. The other two were fixture corrections. The change
adds zero domain files, dependencies, and CLI friction entries.

The branch is `surfaces/p2-history-view`. L2 owns the clean-clone gate
and the Task update. The final run was the locked check at 16:45:38
UTC−05. All runs have ended. The final process census found zero members
across 219 owned groups, 33 scratch roots absent, and 42 closed listeners.
The checks included the previous failed receipts. The isolated source
copy, runtime root, compiled stock server, Engine copy, and Bun compiler
temporary were released after the final rehash and holder check.
Raw Keychain matches and their PID, PGID, and PPID remain in the private
run receipts. The final attribution census found four distinct A.6
exclusions. Each was from PID and PGID 8492, PPID 1. No run reported an
unclassified match.
