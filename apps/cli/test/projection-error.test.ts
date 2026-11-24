import { afterAll, expect, it, vi } from "vitest";
import {
  CliErrorDetails,
  CliErrorResponse,
  ConflictDetails,
  FilterWordErrors,
  ProfileDeleteDetails,
  RowDetails,
} from "../src/error-shape.ts";
import { renderFailure } from "../src/failure-output.ts";
import { extra } from "./extras.ts";
import { failureGoldens } from "./failure-goldens.ts";
import { failures } from "./failure-scenarios.ts";

// P2 56ed3610, the error family: candidate 15 prints a failure through `encodeResponse(ErrorResponse, ...)`
// (presentation.ts:282), whose `details` are a closed union (presentation.ts:187). Every server object a failure carries
// (the Task that changed, the Tasks in a Dependency error, the Task lookup) has an extra key here, at every depth, and the
// bytes must be the same, in JSON, Markdown and table; and the JSON is in candidate 15's key order.
vi.useFakeTimers();
vi.setSystemTime(new Date("2030-01-01T00:00:00.000Z"));
afterAll(() => vi.useRealTimers());

const clean = failures(false);
const dirty = failures(true);
const names = Object.keys(clean);

// (The lookup names its keys itself, so the extra key never gets that far; it is in the list so its bytes are pinned too.)
it("has an extra key on the objects each failure carries", () => {
  for (const name of names.filter((each) => each !== "task not found"))
    expect(JSON.stringify(dirty[name]?.details)).toContain(extra);
  expect(JSON.stringify(clean["task changed"]?.details)).not.toContain(extra);
});

it.each(["json", "md", "table"] as const)(
  "prints the same %s bytes for every failure with an extra key on every object",
  (format) => {
    for (const name of names) {
      const [on, off] = [dirty[name], clean[name]];
      if (!on || !off) throw new Error(`no failure called ${name}`);
      expect(renderFailure(on, format), name).toBe(renderFailure(off, format));
    }
  },
);

it("lists exactly the failures it has goldens for", () => {
  expect(Object.keys(failureGoldens)).toEqual(names);
});

it.each(names)("prints %s in candidate 15's key order", (name) => {
  const failure = clean[name];
  if (!failure) throw new Error(`no failure called ${name}`);
  expect(JSON.stringify(JSON.parse(renderFailure(failure, "json")))).toBe(
    failureGoldens[name],
  );
});

// The print and the published `error` document share their details: the Task lookup and the six Dependency errors are the
// same schemas a transfer row prints, so a cut tested on one is the cut of the other.
it("shares the lookup and the Dependency errors with the transfer rows", () => {
  const members = CliErrorDetails.members;
  expect(members[0]).toBe(ConflictDetails);
  expect(members[1]).toBe(ProfileDeleteDetails);
  expect(members.at(-1)).toBe(FilterWordErrors);
  expect(members.slice(2, -1)).toEqual(RowDetails.members.slice(1));
  for (const [index, member] of members.slice(2, -1).entries())
    expect(member).toBe(RowDetails.members[index + 1]);
});

it("names the keys of the Task that changed, Profile deletion count, and of the filter words", () => {
  expect(Object.keys(ConflictDetails.fields)).toEqual([
    "current_version",
    "latest",
  ]);
  expect(Object.keys(ProfileDeleteDetails.fields)).toEqual([
    "visible_task_count",
  ]);
  expect(Object.keys(FilterWordErrors.fields)).toEqual(["errors"]);
  expect(Object.keys(FilterWordErrors.fields.errors.value.fields)).toEqual([
    "kind",
    "start",
    "end",
    "word",
  ]);
  for (const member of CliErrorResponse.members)
    expect(Object.keys(member.fields)).toEqual([
      "generated_at",
      "code",
      "message",
      "details",
      "exit_code",
      "exit_meaning",
    ]);
});
