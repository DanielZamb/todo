import assert from "node:assert/strict";
import { join } from "node:path";
import { decodeSpanSample } from "@todo/profiler";
import {
  loadPackagedEngine,
  openStore,
  type StorageObservation,
  type Store,
} from "@todo/store";
import { Effect } from "effect";
import { barrierCases, invalidRecordCase } from "./feed-barriers.ts";
import { batchCases } from "./feed-batches.ts";
import { assertPrivate } from "./feed-store.ts";
import { idleCases, waitCases } from "./feed-wait.ts";

const [, , root, only] = process.argv;
if (!root) throw new Error("Expected scratch directory path");
const directory = root;
const engine = loadPackagedEngine();
const samples: StorageObservation[] = [];

async function run(
  name: string,
  test: (store: Store) => Promise<{ readonly case: string }>,
) {
  if (only !== undefined && only !== name) return;
  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({
          path: join(directory, name),
          walByteLimit: 4 * 1024 * 1024,
          observe: (sample) => samples.push(sample),
        }),
        (store) => Effect.promise(() => test(store)),
      ),
    ),
  );
  console.log(JSON.stringify(result));
}

await run("shared", batchCases);
await run("wait", (store) => waitCases(store, samples));
await run("idle", (store) => idleCases(store, samples));
await run("barriers", barrierCases);
await run("invalid", invalidRecordCase);
assertPrivate(samples);
if (only === undefined) {
  const phases = samples.flatMap(
    ({ engine: _engine, operation: _operation, ...span }) => {
      if (
        !("operation" in span.metadata) ||
        span.metadata.operation !== "stream"
      )
        return [];
      assert.equal(decodeSpanSample(span)._tag, "Some");
      return [[span.stage, span.metadata.statement, span.outcome]];
    },
  );
  assert.deepEqual(
    [...new Set(phases.map((phase) => JSON.stringify(phase)))].sort(),
    [
      '["database","store.read","completed"]',
      '["database","stream.tail","completed"]',
      '["history_decode","stream.tail","completed"]',
      '["history_decode","stream.tail","failed"]',
    ],
  );
  console.log(
    JSON.stringify({ engine: engine.version, streamSamples: phases.length }),
  );
}
