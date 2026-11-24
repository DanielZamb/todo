import { randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { SpanSample } from "@todo/profiler";
import { openStore, type Store } from "@todo/store";
import { Effect } from "effect";
import { dailySnapshots } from "../../src/daily-snapshots.ts";
import type { JobClock } from "../../src/job.ts";
import { openProvisioning } from "../../src/provisioning/runtime.ts";
import { provision } from "./discover-http.ts";

const directory = process.argv[2];
if (!directory) throw new Error("Expected a scratch directory");
const database = join(directory, "todo.db");
const snapshots = join(directory, "snapshots");

// Time moves only when the fixture moves it, so nothing here sleeps.
let time = Date.parse("2026-11-21T12:00:00.000Z");
const sleepers: { at: number; wake: () => void }[] = [];
const clock: JobClock = {
  now: () => time,
  sleep: (ms) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          sleepers.push({ at: time + ms, wake: resolve });
        }),
    ),
};
async function advance(ms: number) {
  time += ms;
  for (const sleeper of sleepers.splice(0)) {
    if (sleeper.at <= time) sleeper.wake();
    else sleepers.push(sleeper);
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
}

const samples: SpanSample[] = [];
const observe = (sample: SpanSample) => samples.push(sample);
const manifests = () =>
  readdirSync(snapshots)
    .filter((name) => /^[a-f0-9-]{36}\.json$/.test(name))
    .map((name) => JSON.parse(readFileSync(join(snapshots, name), "utf8")))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(({ created_at, reason, task_counts }) => ({
      created_at,
      reason,
      task_counts,
    }));
const outcomes = () =>
  samples.map(({ stage, outcome, metadata }) => ({ stage, outcome, metadata }));

function use<A>(body: (store: Store) => Promise<A>) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(
        openStore({ path: database, walByteLimit: 64 * 1024 * 1024 }),
        (store) => Effect.promise(() => body(store)),
      ),
    ),
  );
}

const result: Record<string, unknown> = {};

// 1 and 2: nothing before init, then exactly one daily right after the first init.
await use(async (store) => {
  const daily = dailySnapshots(store, observe, clock);
  result.beforeInit = {
    delay: daily.tick(),
    exists: readdirSync(directory).includes("snapshots"),
  };
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        yield* openProvisioning(
          store,
          () => time,
          undefined,
          () => daily.tick(),
        );
        yield* Effect.promise(async () => {
          result.firstInit = await provision(`${database}.sock`, {
            kind: "init",
            profile: "work",
            passphrase: "scratch daily fixture passphrase",
          }).then(({ kind }) => kind);
          result.afterFirstInit = manifests();
          await provision(`${database}.sock`, {
            kind: "init",
            profile: "play",
          });
          result.afterSecondInit = manifests().length;
        });
      }),
    ),
  );
});

// 3: a restart on the same UTC date takes nothing more.
await use(async (store) => {
  const daily = dailySnapshots(store, observe, clock);
  result.restartDelay = daily.tick();
  result.afterRestart = manifests().length;
});

// 4: crossing midnight on the injected clock takes the next daily and prunes.
await use(async (store) => {
  const first = manifests()[0];
  const files = readdirSync(snapshots).filter((name) => name.endsWith(".json"));
  const source = JSON.parse(
    readFileSync(join(snapshots, files[0] ?? ""), "utf8"),
  );
  for (let ago = 1; ago <= 12; ago++) {
    const id = randomUUID();
    copyFileSync(
      join(snapshots, `${source.id}.sqlite`),
      join(snapshots, `${id}.sqlite`),
    );
    writeFileSync(
      join(snapshots, `${id}.json`),
      JSON.stringify({
        ...source,
        id,
        reason: "manual",
        created_at: new Date(Date.UTC(2026, 10, 21 - ago, 8)).toISOString(),
      }),
      { mode: 0o600 },
    );
  }
  const daily = dailySnapshots(store, observe, clock);
  const delay = daily.tick();
  const fiber = Effect.runFork(daily.follow(delay));
  await new Promise((resolve) => setTimeout(resolve, 50));
  await advance(delay - 1);
  result.beforeMidnight = manifests().length;
  await advance(2);
  const kept = manifests();
  result.afterMidnight = {
    first,
    count: kept.length,
    newest: kept
      .slice(0, 2)
      .map(({ created_at, reason }) => ({ created_at, reason })),
    keptDays: kept.map(({ created_at }) => created_at.slice(0, 10)),
  };

  // 5: a failed attempt is recorded and tried again a minute later.
  const before = readdirSync(snapshots).sort();
  chmodSync(snapshots, 0o500);
  await advance(24 * 60 * 60 * 1000);
  const failedFiles = readdirSync(snapshots).sort();
  result.failed = {
    unchanged: JSON.stringify(failedFiles) === JSON.stringify(before),
    outcomes: outcomes().slice(-2),
  };
  // The fault stays: each retry, exactly a minute on, fails again and is
  // recorded again, because a minute is the collapse window and a failure
  // exactly that far on is recorded.
  const afterFirst = outcomes().length;
  for (let retry = 1; retry <= 3; retry++) await advance(60 * 1000);
  result.persistent = {
    passes: 3,
    unchanged:
      JSON.stringify(readdirSync(snapshots).sort()) === JSON.stringify(before),
    outcomes: outcomes().slice(afterFirst),
  };
  chmodSync(snapshots, 0o700);
  await advance(60 * 1000);
  result.retried = { newest: manifests()[0], outcomes: outcomes().slice(-1) };
  fiber.interruptUnsafe();
});

console.log(JSON.stringify(result));
