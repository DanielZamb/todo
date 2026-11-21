import { expect, it } from "@effect/vitest";
import {
  decodeSpanSample,
  measureSpan,
  walFramesWritten,
} from "../src/index.ts";

it("keeps each WAL phase's duration and busy count, with unknown distinct from zero", () => {
  const samples = [
    { stage: "wal.queue", duration_ms: 8, metadata: { busy_count: 0 } },
    { stage: "wal.begin", duration_ms: 2.125, metadata: { busy_count: 2 } },
    { stage: "wal.body", duration_ms: 0, metadata: { busy_count: 0 } },
    { stage: "wal.commit", duration_ms: 3, metadata: { busy_count: null } },
    { stage: "wal.rollback", duration_ms: 1, metadata: { busy_count: 1 } },
  ].map((sample) => ({ ...sample, start_ms: 5, outcome: "completed" }));
  expect(
    samples
      .map(decodeSpanSample)
      .map((result) => (result._tag === "Some" ? result.value : null)),
  ).toEqual(samples);
  expect(decodeSpanSample({ ...samples[0], duration_ms: -1 })._tag).toBe(
    "None",
  );
  expect(
    decodeSpanSample({ ...samples[1], metadata: { busy_count: -1 } })._tag,
  ).toBe("None");
});

it("allows partial PASSIVE progress and only accepts checkpoint metadata at the checkpoint stage", () => {
  const checkpoint = {
    stage: "wal.checkpoint",
    start_ms: 5,
    duration_ms: 0,
    outcome: "completed",
    metadata: {
      mode: "PASSIVE",
      result: "ok",
      log_frames: 4,
      checkpointed_frames: 3,
      backlog_frames: 1,
      wal_bytes: 16512,
      oldest_read_lease_ms: null,
      page_size: 4096,
    },
  };
  const decoded = decodeSpanSample(checkpoint);
  expect(decoded._tag === "Some" && decoded.value).toEqual(checkpoint);
  expect(decodeSpanSample({ ...checkpoint, stage: "wal.commit" })._tag).toBe(
    "None",
  );
  expect(
    decodeSpanSample({
      ...checkpoint,
      metadata: { ...checkpoint.metadata, mode: "PRAGMA wal_checkpoint" },
    })._tag,
  ).toBe("None");
  expect(
    decodeSpanSample({
      ...checkpoint,
      metadata: { ...checkpoint.metadata, page_size: 0 },
    })._tag,
  ).toBe("None");
  expect(
    decodeSpanSample({
      ...checkpoint,
      metadata: { ...checkpoint.metadata, path: "/private/fixture" },
    })._tag,
  ).toBe("None");
});

it("derives frame deltas only within a known cycle", () => {
  expect(walFramesWritten(3, 7, "same_cycle")).toBe(4);
  expect(walFramesWritten(3, 3, "same_cycle")).toBe(0);
  expect(walFramesWritten(3, 7, "reset")).toBeNull();
  expect(walFramesWritten(3, 7, "unknown")).toBeNull();
  expect(walFramesWritten(7, 3, "same_cycle")).toBeNull();
  expect(walFramesWritten(null, 7, "same_cycle")).toBeNull();
  expect(walFramesWritten(3, null, "same_cycle")).toBeNull();
  expect(walFramesWritten(3.5, 7, "same_cycle")).toBeNull();
});

it("measures successful work once and sends its original result to the observer", () => {
  const transcript: unknown[] = [];
  const ticks = [9, 11.125];
  const result = measureSpan(
    () => {
      transcript.push("work");
      return 14;
    },
    (interval, value) => transcript.push({ interval, value }),
    () => ticks.shift() ?? Number.NaN,
  );
  expect(result).toBe(14);
  expect(transcript).toEqual([
    "work",
    { interval: { start_ms: 9, duration_ms: 2.125 }, value: 14 },
  ]);
});

it("preserves successful work when the clock or observer fails", () => {
  const fail = () => {
    throw new Error("diagnostic failure");
  };
  expect(
    measureSpan(
      () => 7,
      fail,
      () => 0,
    ),
  ).toBe(7);
  expect(measureSpan(() => 7, fail, fail)).toBe(7);
});

it("keeps a reversed clock as a gap", () => {
  const ticks = [9, 6];
  const observed: unknown[] = [];
  expect(
    measureSpan(
      () => 7,
      (sample) => observed.push(sample),
      () => ticks.shift() ?? 0,
    ),
  ).toBe(7);
  expect(observed).toEqual([]);
});

it("propagates the original work failure and emits no successful Span", () => {
  const failure = new Error("Engine validation failed");
  const observed: unknown[] = [];
  expect(() =>
    measureSpan(
      () => {
        throw failure;
      },
      (sample) => observed.push(sample),
      () => 3,
    ),
  ).toThrow(failure);
  expect(observed).toEqual([]);
});
