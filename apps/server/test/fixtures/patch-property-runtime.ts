import assert from "node:assert/strict";
import { join } from "node:path";
import type { SpanObserver } from "@todo/client-core";
import type { SpanSample } from "@todo/profiler";
import {
  type AppendObserver,
  loadPackagedEngine,
  openStore,
} from "@todo/store";
import { Effect } from "effect";
import { crashCase, crashChild } from "./patch-property-crash.ts";
import { generatedProperty } from "./patch-property-generated.ts";
import { seeds } from "./patch-property-history.ts";
import { literalProperty } from "./patch-property-literal.ts";
import { liveClient } from "./patch-property-live.ts";
import { orderedDelivery } from "./patch-property-order.ts";
import { expiredCase, resetCases } from "./patch-property-reset.ts";
import { revokedBuffer } from "./patch-property-revocation.ts";
import { seriesCutCases } from "./patch-property-series.ts";
import { writerCases } from "./patch-property-writer.ts";

const [mode, scratch, server] = process.argv.slice(2);
assert(scratch);
const root = scratch;
const engine = loadPackagedEngine();
assert.equal(engine.version, "3.54.1");

if (mode === "child-before-commit" || mode === "child-after-commit") {
  await crashChild(
    root,
    mode === "child-before-commit" ? "before-commit" : "after-commit",
  );
} else {
  assert(mode);
  const spans = new Map<
    string,
    { count: number; minMs: number; maxMs: number }
  >();
  const invalid: string[] = [];
  function record(key: string, duration: number) {
    if (!Number.isFinite(duration) || duration < 0) invalid.push(key);
    const previous = spans.get(key);
    spans.set(key, {
      count: (previous?.count ?? 0) + 1,
      minMs: Math.min(previous?.minMs ?? duration, duration),
      maxMs: Math.max(previous?.maxMs ?? duration, duration),
    });
  }
  const observe: SpanObserver = (sample, trace) => {
    if (sample.stage === "sync_patch" && trace !== undefined)
      invalid.push("an autonomous Patch inherited a Trace");
    if (sample.stage.startsWith("sync_"))
      record(`client ${sample.stage} ${sample.outcome}`, sample.duration_ms);
  };
  const appendObserve: AppendObserver = (sample) =>
    record(`Append ${sample.stage} ${sample.outcome}`, sample.duration_ms);
  const serverObserve = (sample: SpanSample) => {
    if (sample.stage === "encoding" && sample.metadata?.operation === "stream")
      record("server stream encoding", sample.duration_ms);
  };
  const cases: Record<string, () => Effect.Effect<unknown, unknown>> = {
    generated: () =>
      Effect.forEach(seeds, (seed) =>
        runStore(`g${seed}`, (store) =>
          generatedProperty(store, seed, observe, appendObserve, serverObserve),
        ),
      ),
    literal: () =>
      runStore("literal", (store) => literalProperty(store, false)),
    "omit-d": () => runStore("omit-d", (store) => literalProperty(store, true)),
    order: () => runStore("order", (store) => orderedDelivery(store, observe)),
    writer: () => runStore("writer", writerCases),
    reset: () => runStore("reset", (store) => resetCases(store, observe)),
    expired: () => runStore("expired", (store) => expiredCase(store, observe)),
    revoked: () => runStore("revoked", revokedBuffer),
    "series-cuts": () => runStore("series-cuts", seriesCutCases),
    crash: () =>
      Effect.promise(async () => [
        await crashCase(join(root, "pre"), "before-commit"),
        await crashCase(join(root, "post"), "after-commit"),
      ]),
    live: () => {
      assert(server, "Packaged server path");
      return Effect.promise(() => liveClient(root, server, observe));
    },
  };
  function runStore<A, E>(
    name: string,
    test: (
      store: import("@todo/store").Store,
    ) => Effect.Effect<A, E, import("effect/Scope").Scope>,
  ) {
    return Effect.scoped(
      Effect.flatMap(
        openStore({
          path: join(root, name),
          walByteLimit: 8 * 1024 * 1024,
          observe(sample) {
            if (sample.stage === "wal.commit" && sample.operation === "write")
              record("store Writer COMMIT", sample.duration_ms);
            if (
              sample.stage === "database" &&
              sample.metadata.operation === "stream"
            )
              record(`store ${sample.metadata.statement}`, sample.duration_ms);
          },
        }),
        test,
      ),
    );
  }

  const selected = Object.entries(cases).filter(([name]) =>
    mode === "all" ? name !== "omit-d" : name === mode,
  );
  assert(selected.length > 0, `Unknown native case ${mode}`);
  for (const [name, use] of selected) {
    try {
      const result = await Effect.runPromise(use());
      console.log(JSON.stringify({ name, engine: engine.version, result }));
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
      break;
    }
  }
  if (mode === "all" && process.exitCode !== 1) {
    for (const key of [
      "client sync_bootstrap completed",
      "client sync_patch completed",
      "client sync_patch failed",
      "client sync_reset completed",
      "Append domain completed",
      "Append graph completed",
      "Append projection completed",
      "store Writer COMMIT",
      "store store.read",
      "store stream.tail",
      "server stream encoding",
    ])
      assert(spans.has(key), `Missing measured Span ${key}`);
    assert.deepEqual(invalid, []);
    console.log(
      JSON.stringify({ name: "spans", samples: Object.fromEntries(spans) }),
    );
  }
}
