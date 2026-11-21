# P2 early HTTP 413

Task `1c713029-c363-4bf2-95c8-792d62660fc7`, Version 1. Ledger row `http.request-body.limit`.

`admitRequest` checks Host, Origin, browser fetch site and media, then compares a decimal `Content-Length` with the 28 MiB limit from `body.ts`. A greater length takes the empty application 413 path before access to the Web Request body. The existing response middleware supplies `X-Todo-Contract-Major: 1`. Equality, chunked input and input without a declared length continue through the bounded reader before query and payload checks. The reader counts bytes and copies accepted chunks into owned blocks. Bun's separate 29 MiB backstop still returns an empty native 413 without the application header for a declaration above its cap. [Admission](../../apps/server/src/http/admission.ts) · [Body reader](../../apps/server/src/http/body.ts) · [M2-7 transport](M2-7.md)

## Packaged HTTP evidence

A Node HTTP caller ran the normal compiled server with its packaged SQLite Engine 3.54.1 in a fresh scratch home on port 0. The baseline was `dbbb736b6a62c2c499c95fa75656a20e17bd301d`, tree `0ffcb896bf85e51753a6fe19f2c584910355f82d`. The branch fast-forwarded to main `66684b8b208472c6b0579b22a336ea28fb4f15fc` before the fix. Frozen offline install, baseline normal compile, and all five isolation controls exited 0. The historical candidate 15 headers-only probe returned an empty 413. [M5-3 boundary evidence](M5-3.md#shared-behavior-and-follow-up), manifest `98b61dffc352112222dadaadbea60fdbfda1e9534e202fddf100b5cb624430d2`.

| Request | Baseline | Fixed |
| --- | --- | --- |
| Fixed 29,360,129 declared, zero bytes sent | No response within 1.2 s | Empty 413, major 1 |
| Fixed 29,360,128 bytes | Payload 400, major 1 | Payload 400, major 1 |
| Fixed 29,360,129 declared, with body | Full upload, empty 413, major 1 | Two-byte prefix, empty 413, major 1 |
| Chunked 29,360,128 bytes | Payload 400, major 1 | Payload 400, major 1 |
| Chunked 29,360,129 bytes | Empty 413, major 1 | Empty 413, major 1 |
| Larger chunked upload, 30,408,705 intended and 29,361,152 submitted | See M2-7 | Empty 413, major 1 |
| Fixed 30,408,705 declared, zero bytes sent | Empty native 413, no major | Empty native 413, no major |
| Oversize with invalid Host, Origin, or media | 403, 403, or 415, all major 1 | 403, 403, or 415, all major 1 |

The baseline and fixed Node checks exited 0. The packaged suite plus the admission and bounded-reader tests exited 0, 10 tests passed. The admission test observed zero pulls for a refused declaration. With the guard removed, the admission assertion failed at 400 versus 413 and the compiled caller's literal public response assertion failed at no status or major versus 413 and major 1. The associated packaged test timed out waiting for a response. All three mutant checks exited 1. The mutant digest is `7f8f5b8b8a181f37b169b5ba3b02af65a689962fac6273781b96c3d1fbec8a52`.

Three caller corrections took one round each. A long scratch socket path prevented the first baseline startup. The corrected caller used a short scratch database path. The first fixed caller attempted the full 29,360,129-byte upload and hit `EPIPE` as the connection closed. That caller exited 1 and the server exited 0. The fixed-length +1 proof uses a known prefix. The first committed packaged run also hit `EPIPE` while sending a larger chunked upload and exited 1. The paced caller sends the full 28 MiB +1 body and awaits 413 before sending a terminating chunk. In a separate larger-upload case it sends 28 MiB plus 1 KiB of its intended 29 MiB +1, then receives the application 413. Every stock and mutant server that reached HTTP readiness shut down with exit 0. The cumulative census found all owned ports and process groups closed.

Local receipts are in `.scratch/p2-early-413/`. `http-baseline-rerun.log`, `http-staged.log`, `http-staged-rerun.log`, and `http-committed.log` capture the initial comparisons and sender errors. `mutant.log` captures the red assertions. `http-paced.log` records each intended and submitted byte count. `check-paced-staged.log`, `gate-final-committed.log`, and `http-final.log` bind the final staged and clean-clone gates and packaged rerun to the tree and build identities.

The author traced the normal adapter and found one application body limit and one transport backstop, with no domain rule in admission. Completion, caller usability, form, and all four abstraction criteria pass in the author's HTTP run. The caller can abandon the upload on 413 and retry with an admitted length. Domain files, Spans, budget rows and CLI friction entries added were all zero.

**Proof levels.** Capture and logic are shown. Author hands-on use is shown by the compiled HTTP caller. PLATFORM's independent caller and non-author integration gate are separate receipts.

## Independent PLATFORM review (§9)

**Structure passes.** Admission compares the declared length before it accesses the body, after the existing Host, Origin and media checks. The comparison uses the body reader's existing limit. The reader still counts the bytes submitted under chunked framing. The packaged HTTP suite shares one sender for the different request encodings and exercises the new decision in a separate test.

**Post-implementation review passes.** An independent Node caller used the committed package `8b9b1cce51b671b438fa455422029cd0f2de2557` with a read-only Token on Quick add. A declaration of 29,360,129 bytes returned 413 with an empty body and major 1 when the caller had sent zero bytes and again after one byte. At exactly 29,360,128 bytes, fixed and chunked requests both returned 200 and the same complete Quick add draft. A full chunked upload one byte above the limit received the application 413.

For a planned 30,408,705-byte upload, the chunked caller stopped on the application 413 after submitting 29,364,224 bytes. Declaring the full length in advance returned the empty native 413 with no major header. The server then answered a fresh health request and shut down cleanly. The seven response bodies, request framing, byte counts, binary identities and census are in the 17-file private manifest `ff07355e86ab24e4428f35bc84efdceaf5982ba2bcefed9198f375c7fd2c4527`. PLATFORM independently clean-gated the product and the fixture follow-up. These observations cover packaged HTTP use. Owner use and rendered performance remain open.
