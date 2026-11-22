import { expect, it } from "@effect/vitest";
import {
  assertGuardedLoad,
  readReceipts,
} from "../scripts/electron/candidate/launch-order.ts";

const receipt = (kind: string, fields: object = {}) =>
  JSON.stringify({ boundary: "b", kind, ...fields });
const good = [
  receipt("electron-main-controls", { pid: 1 }),
  receipt("loading", { event: "did-start-loading" }),
  receipt("loading", { event: "did-finish-load" }),
  receipt("clipboard-guard-acknowledged"),
  receipt("renderer-loaded", { pid: 2 }),
];
const run = (lines: readonly string[]) =>
  assertGuardedLoad(readReceipts(lines.join("\n")));

it("accepts the blank-first order: controls, blank document, guard acknowledged, then the application", () => {
  expect(() => run(good)).not.toThrow();
});

it("reads only the host's JSON receipts and ignores Chromium's own log lines", () => {
  const noisy = [
    "[1121/000000.000:INFO:foo.cc(1)] hello",
    ...good,
    "not json {",
    "{broken",
  ];
  expect(readReceipts(noisy.join("\n")).map(({ kind }) => kind)).toEqual(
    readReceipts(good.join("\n")).map(({ kind }) => kind),
  );
  expect(() => run(noisy)).not.toThrow();
});

it("is void when the guard was never acknowledged", () => {
  expect(() =>
    run(good.filter((line) => !line.includes("clipboard-guard"))),
  ).toThrow(/exactly one clipboard-guard-acknowledged/);
});

it("is void when the application loaded before the guard was acknowledged", () => {
  const [controls, start, finish, ack, loaded] = good as [
    string,
    string,
    string,
    string,
    string,
  ];
  expect(() => run([controls, start, finish, loaded, ack])).toThrow(
    /guard must be acknowledged/,
  );
});

it("is void when the inert blank navigation never started", () => {
  expect(() =>
    run(good.filter((line) => !line.includes("did-start-loading"))),
  ).toThrow(/blank navigation never started/);
});

it("is void when the guard was acknowledged twice or a process went away", () => {
  expect(() => run([...good, receipt("clipboard-guard-acknowledged")])).toThrow(
    /exactly one/,
  );
  expect(() =>
    run([...good, receipt("process-gone", { type: "renderer" })]),
  ).toThrow(/went away/);
});

it("is void without the isolation controls' receipt", () => {
  expect(() => run(good.slice(1))).toThrow(
    /exactly one electron-main-controls/,
  );
});
