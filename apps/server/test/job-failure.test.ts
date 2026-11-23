import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  classifyFailure,
  failureCollapseMs,
  recordsFailure,
} from "../src/job-failure.ts";

function schemaFailure() {
  try {
    Schema.decodeUnknownSync(Schema.String)(1);
  } catch (error) {
    return error;
  }
  throw new Error("Expected a decode failure");
}

it("classifies a SQLite fault by its code as storage, whatever its message says", () => {
  for (const code of [
    "SQLITE_BUSY",
    "SQLITE_FULL",
    "SQLITE_READONLY",
    "SQLITE_CONSTRAINT_TRIGGER",
    "SQLITE_CANTOPEN",
  ])
    expect(
      classifyFailure(Object.assign(new Error("anything"), { code })),
      code,
    ).toBe("storage");
  // Only a code that starts with SQLITE_ is storage: not its message, not a
  // code that merely contains it, not a code that is not text.
  expect(classifyFailure(new Error("SQLITE_BUSY"))).toBe("internal");
  for (const code of ["NOT_SQLITE_BUSY", "sqlite_busy", "", 5, null])
    expect(
      classifyFailure(Object.assign(new Error("x"), { code })),
      String(code),
    ).toBe("internal");
});

it("classifies a failed decode as validation, an interruption as aborted and the rest as internal", () => {
  expect(classifyFailure(schemaFailure())).toBe("validation");
  const abort = new AbortController();
  abort.abort();
  expect(classifyFailure(abort.signal.reason)).toBe("aborted");
  expect(
    classifyFailure(Object.assign(new Error("stop"), { name: "AbortError" })),
  ).toBe("aborted");
  for (const other of [
    new Error("boom"),
    Object.assign(new Error("denied"), { code: "EACCES" }),
    "a string",
    null,
    undefined,
    42,
  ])
    expect(classifyFailure(other)).toBe("internal");
});

it("checks the code before the name, so a SQLite error is never aborted", () => {
  expect(
    classifyFailure(
      Object.assign(new Error("x"), {
        name: "AbortError",
        code: "SQLITE_IOERR",
      }),
    ),
  ).toBe("storage");
});

it("records a first failure and holds the same kind back for a minute of the job's clock", () => {
  expect(failureCollapseMs).toBe(60_000);
  const at = 1_000_000;
  expect(recordsFailure(undefined, at)).toBe(true);
  expect(recordsFailure(at, at)).toBe(false);
  expect(recordsFailure(at, at + 1_000)).toBe(false);
  expect(recordsFailure(at, at + 59_999)).toBe(false);
});

it("records again at exactly a minute and after", () => {
  const at = 1_000_000;
  expect(recordsFailure(at, at + 60_000)).toBe(true);
  expect(recordsFailure(at, at + 60_001)).toBe(true);
  expect(recordsFailure(at, at + 86_400_000)).toBe(true);
});

it("records when the clock was set back, so a moved clock cannot silence a job", () => {
  const at = 1_000_000;
  expect(recordsFailure(at, at - 1)).toBe(true);
  expect(recordsFailure(at, at - 86_400_000)).toBe(true);
});
