import { expect, it } from "@effect/vitest";
import type { SpanSample } from "@todo/profiler";
import { Effect, Schema } from "effect";
import { type JobClock, job, waitUpTo } from "../src/job.ts";

// No store, no SQLite and no real time: a pass is a function the test writes,
// and the clock moves only when the test moves it.
function setup(
  behaviour: {
    run?: () => boolean;
    wrote?: () => void;
    wait?: () => number;
    observe?: (sample: SpanSample) => void;
    now?: () => number;
  } = {},
  operation: "credentials" | "reminders" | "snapshots" = "credentials",
) {
  let time = 1_700_000_000_000;
  const samples: SpanSample[] = [];
  const sleepers: { ms: number; resolve: () => void }[] = [];
  const clock: JobClock = {
    now: behaviour.now ?? (() => time),
    sleep: (ms) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            sleepers.push({ ms, resolve });
          }),
      ),
  };
  const made = job({
    operation,
    observe:
      behaviour.observe ??
      ((sample) => {
        samples.push(sample);
      }),
    clock,
    run: behaviour.run ?? (() => true),
    ...(behaviour.wrote === undefined ? {} : { wrote: behaviour.wrote }),
    wait: behaviour.wait ?? (() => 250),
    retry: 1_000,
  });
  return {
    ...made,
    samples,
    sleepers,
    advance: (ms: number) => {
      time += ms;
    },
    set: (value: number) => {
      time = value;
    },
  };
}

const sqlite = (code = "SQLITE_BUSY") =>
  Object.assign(new Error("database is locked at /secret/path"), { code });
// A job Span's metadata, as the job writes it.
const metadataOf = (sample: SpanSample | undefined) =>
  (sample?.metadata ?? {}) as { operation?: string; error?: string };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

it("records a completed Span with the job's operation when the pass wrote, and waits as the job says", () => {
  const { tick, samples } = setup();
  expect(tick()).toBe(250);
  expect(samples).toHaveLength(1);
  const [sample] = samples;
  expect(sample).toMatchObject({
    stage: "job",
    outcome: "completed",
    metadata: { operation: "credentials" },
  });
  expect(sample?.metadata).toEqual({ operation: "credentials" });
  expect(Number.isFinite(sample?.duration_ms)).toBe(true);
});

it("records nothing for a pass that wrote nothing, and still waits", () => {
  const { tick, samples } = setup({ run: () => false, wait: () => 77 });
  expect(tick()).toBe(77);
  expect(samples).toEqual([]);
});

it("tells the caller after a recorded write only, and a throw there changes nothing", () => {
  let told = 0;
  const wrote = setup({
    wrote: () => {
      told++;
      throw new Error("the streams are gone");
    },
  });
  expect(wrote.tick()).toBe(250);
  expect(told).toBe(1);
  expect(wrote.samples).toHaveLength(1);
  const quiet = setup({
    run: () => false,
    wrote: () => {
      told++;
    },
  });
  quiet.tick();
  expect(told).toBe(1);
});

it("never collapses completed Spans", () => {
  const { tick, samples } = setup();
  for (let pass = 0; pass < 5; pass++) tick();
  expect(samples.map(({ outcome }) => outcome)).toEqual([
    "completed",
    "completed",
    "completed",
    "completed",
    "completed",
  ]);
});

it("records a thrown pass as failed with its kind, never its message, and retries after the retry wait", () => {
  let waits = 0;
  const failing = setup({
    run: () => {
      throw sqlite();
    },
    wait: () => {
      waits++;
      return 5;
    },
  });
  expect(failing.tick()).toBe(1_000);
  expect(waits).toBe(0);
  expect(failing.samples).toHaveLength(1);
  expect(failing.samples[0]).toMatchObject({
    stage: "job",
    outcome: "failed",
    metadata: { operation: "credentials", error: "storage" },
  });
  expect(JSON.stringify(failing.samples)).not.toContain("secret");
  expect(JSON.stringify(failing.samples)).not.toContain("locked");
});

it("names each kind: storage, validation, aborted and internal", () => {
  const faults: [unknown, string][] = [
    [sqlite("SQLITE_FULL"), "storage"],
    [
      (() => {
        try {
          Schema.decodeUnknownSync(Schema.String)(1);
        } catch (error) {
          return error;
        }
      })(),
      "validation",
    ],
    [Object.assign(new Error("stop"), { name: "AbortError" }), "aborted"],
    [new Error("boom"), "internal"],
  ];
  for (const [fault, kind] of faults) {
    const { tick, samples } = setup({
      run: () => {
        throw fault;
      },
    });
    tick();
    expect(samples[0]?.metadata, kind).toEqual({
      operation: "credentials",
      error: kind,
    });
  }
});

it("records a failure of a kind once a minute, exactly sixty seconds later again, never at fifty-nine", () => {
  const { tick, samples, advance } = setup({
    run: () => {
      throw sqlite();
    },
  });
  tick();
  for (let second = 1; second < 60; second++) {
    advance(1_000);
    tick();
  }
  // Fifty-nine seconds after the first: still one Span.
  expect(samples).toHaveLength(1);
  advance(1_000);
  tick();
  // Sixty seconds after the first: recorded again.
  expect(samples).toHaveLength(2);
  advance(59_999);
  tick();
  expect(samples).toHaveLength(2);
  advance(1);
  tick();
  expect(samples).toHaveLength(3);
});

it("collapses per kind: another kind inside the minute is recorded", () => {
  const faults = [sqlite(), new Error("boom")];
  let next = 0;
  const { tick, samples, advance } = setup({
    run: () => {
      throw faults[next++ % 2];
    },
  });
  tick();
  advance(1_000);
  tick();
  advance(1_000);
  tick();
  advance(1_000);
  tick();
  expect(samples.map((sample) => metadataOf(sample).error)).toEqual([
    "storage",
    "internal",
  ]);
});

it("collapses per job: another job with the same fault records its own", () => {
  const throwing = () => {
    throw sqlite();
  };
  const one = setup({ run: throwing }, "credentials");
  const two = setup({ run: throwing }, "reminders");
  one.tick();
  two.tick();
  one.advance(1_000);
  one.tick();
  expect(one.samples).toHaveLength(1);
  expect(two.samples).toHaveLength(1);
  expect(metadataOf(two.samples[0]).operation).toBe("reminders");
});

it("ends a run of failures with any pass that does not throw", () => {
  let failing = true;
  let wrote = false;
  const { tick, samples, advance } = setup({
    run: () => {
      if (failing) throw sqlite();
      return wrote;
    },
  });
  tick();
  advance(1_000);
  tick();
  expect(samples).toHaveLength(1);
  // A pass that wrote nothing and threw nothing is a good pass.
  failing = false;
  advance(1_000);
  tick();
  failing = true;
  advance(1_000);
  tick();
  expect(samples.map(({ outcome }) => outcome)).toEqual(["failed", "failed"]);
  // So is a pass that wrote.
  failing = false;
  wrote = true;
  advance(1_000);
  tick();
  failing = true;
  advance(1_000);
  tick();
  expect(samples.map(({ outcome }) => outcome)).toEqual([
    "failed",
    "failed",
    "completed",
    "failed",
  ]);
});

it("records a failure again when the clock was set back, and survives a clock that throws", () => {
  const { tick, samples, advance, set } = setup({
    run: () => {
      throw sqlite();
    },
  });
  tick();
  advance(1_000);
  tick();
  expect(samples).toHaveLength(1);
  set(1_600_000_000_000);
  tick();
  expect(samples).toHaveLength(2);
  const broken = setup({
    run: () => {
      throw sqlite();
    },
    now: () => {
      throw new Error("no clock");
    },
  });
  expect(broken.tick()).toBe(1_000);
  expect(broken.tick()).toBe(1_000);
  expect(broken.samples).toHaveLength(2);
});

it("records a pass that wrote and then failed to say when to wake as both, completed first", () => {
  const { tick, samples } = setup({
    wait: () => {
      throw sqlite();
    },
  });
  expect(tick()).toBe(1_000);
  expect(samples.map(({ outcome }) => outcome)).toEqual([
    "completed",
    "failed",
  ]);
});

it("is not changed by an observer that throws, and a pass never throws out of tick", () => {
  const { tick } = setup({
    observe: () => {
      throw new Error("diagnostics are down");
    },
  });
  expect(tick()).toBe(250);
  const failing = setup({
    observe: () => {
      throw new Error("diagnostics are down");
    },
    run: () => {
      throw sqlite();
    },
  });
  expect(failing.tick()).toBe(1_000);
});

it("waits the delay, ticks, and sleeps whatever the tick returns", async () => {
  const waits = [250, 400];
  const { follow, samples, sleepers } = setup({
    wait: () => waits.shift() ?? 999,
  });
  const fiber = Effect.runFork(follow(100));
  await flush();
  expect(sleepers.map(({ ms }) => ms)).toEqual([100]);
  expect(samples).toHaveLength(0);
  sleepers[0]?.resolve();
  await flush();
  expect(samples).toHaveLength(1);
  expect(sleepers.map(({ ms }) => ms)).toEqual([100, 250]);
  sleepers[1]?.resolve();
  await flush();
  expect(samples).toHaveLength(2);
  expect(sleepers.map(({ ms }) => ms)).toEqual([100, 250, 400]);
  fiber.interruptUnsafe();
});

it("waits up to a second for the next work, at least a millisecond", () => {
  const now = 1_000_000;
  expect(waitUpTo(null, now)).toBe(1_000);
  expect(waitUpTo(now + 2_500, now)).toBe(1_000);
  expect(waitUpTo(now + 1_000, now)).toBe(1_000);
  expect(waitUpTo(now + 500, now)).toBe(500);
  expect(waitUpTo(now + 1, now)).toBe(1);
  expect(waitUpTo(now, now)).toBe(1);
  expect(waitUpTo(now - 5_000, now)).toBe(1);
});

it("has no next wake before its first pass, then the time of that pass plus the wait it returned", () => {
  const { tick, nextWakeAt, advance, set } = setup({ wait: () => 250 });
  expect(nextWakeAt()).toBeNull();
  set(1_000_000);
  tick();
  expect(nextWakeAt()).toBe(1_000_250);
  advance(400);
  tick();
  expect(nextWakeAt()).toBe(1_000_650);
});

it("plans the retry after a pass that threw, and after one whose wait could not be worked out", () => {
  const failing = setup({
    run: () => {
      throw sqlite();
    },
  });
  failing.set(2_000_000);
  expect(failing.tick()).toBe(1_000);
  expect(failing.nextWakeAt()).toBe(2_001_000);
  const unplanned = setup({
    wait: () => {
      throw sqlite();
    },
  });
  unplanned.set(3_000_000);
  unplanned.tick();
  expect(unplanned.nextWakeAt()).toBe(3_001_000);
});

it("is replaced by every pass, whichever way the one before it ended", () => {
  let fail = true;
  const { tick, nextWakeAt, advance, set } = setup({
    run: () => {
      if (fail) throw sqlite();
      return false;
    },
    wait: () => 40,
  });
  set(5_000_000);
  tick();
  expect(nextWakeAt()).toBe(5_001_000);
  fail = false;
  advance(1_000);
  tick();
  expect(nextWakeAt()).toBe(5_001_040);
  fail = true;
  advance(10);
  tick();
  expect(nextWakeAt()).toBe(5_002_010);
});

it("is null, not a stale time, when the clock cannot be read", () => {
  let readable = true;
  const { tick, nextWakeAt } = setup({
    now: () => {
      if (!readable) throw new Error("no clock");
      return 7_000_000;
    },
    wait: () => 100,
  });
  tick();
  expect(nextWakeAt()).toBe(7_000_100);
  readable = false;
  tick();
  expect(nextWakeAt()).toBeNull();
});
