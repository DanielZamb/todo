# Series occurrences on the HTTP surface

Run `harness/scenarios/http-m54-series-occurrences.json` on an independently prepared Store for each build. The public fixture uses Profile `m54-series` and its scoped read-write credential `m54-series-writer`. Retain the setup and full HTTP exchanges separately for each build.

The seven requests create a Series, edit it, show the edited Task, skip its occurrence, show the cancelled Task, list open Tasks and show the successor. The edited title and Series id survive. The cancelled occurrence stays on October 26. The October 27 exception leaves exactly one open successor dated October 28. Its creation and update instants both come from the Skip reply.

Each build supplies five UUIDs, three UTC instants and the Create sequence. Edit and Skip use the Task id from Create and the concurrency Version returned by the preceding write. Their positions are one and two past Create in the same public generation. Seven response-header witnesses and 21 Version field witnesses cover the seven complete Task representations. Normalization is empty.

The candidate source was `d9a9ef9a8f7f1c49ba309025d33016471389669f`. The 24-member `M5-4/candidate-seven` archive has manifest SHA-256 `42e609756c9179106f192deaf0ba8976ab1d09bac2f29a7eeb657fc335b5ee33`. All seven stock requests returned 200. The canonical Scenario has the same JSON value as the proposed `8847de817b7e61469399c6e264652ac27ee56844b26ba9f740216917c4304678`. Its formatted file SHA-256 is `9f8b0db2c9db9d8936812100ec0c2773d270ff3ed14a9ff901a47d0c7a0d2c22`.

SURFACES replayed the retained candidate wire through the Scenario and exercised the classifier with a controlled rewrite side. The run matched 28 witnesses, nine captures and 29 bindings. Eleven altered responses failed, including changes to the successor date, its clock, the sequence offset, the Version representation and the contract-major header. Genuine paired rewrite evidence belongs to the packaged implementation. The sanctioned Edit attach/detach extension has its own CLI Scenario.
