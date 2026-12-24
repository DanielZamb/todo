import { spawnSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_RESET_SOCKET_FIXTURE;

// Each case is the compiled fixture's own run: the server's provisioning
// listener on a scratch database, spoken to over its real socket and frame
// codec. It runs under the section 5 profile with this test.
function run(name: string) {
  if (!fixture) throw new Error("Set TODO_RESET_SOCKET_FIXTURE");
  const scratch = createScratchDirectory("m66-sock-");
  try {
    const observed = spawnSync(fixture, [name, scratch.path], {
      cwd: scratch.path,
      env: {
        HOME: scratch.path,
        USERPROFILE: scratch.path,
        TMPDIR: scratch.path,
        PATH: process.env.PATH,
      },
      timeout: 50_000,
      encoding: "utf8",
    });
    expect(observed.error).toBeUndefined();
    expect(observed.status, observed.stderr).toBe(0);
    return JSON.parse(observed.stdout.trim().split("\n").at(-1) ?? "{}");
  } finally {
    scratch.remove();
  }
}
// One expectation per field, named by the field, so a failure says which rule
// broke and what it answered.
function matches(
  result: Record<string, unknown>,
  expected: Record<string, unknown>,
) {
  for (const [key, value] of Object.entries(expected))
    expect(result[key], key).toEqual(value);
  expect(Object.keys(result).sort()).toEqual(Object.keys(expected).sort());
}
const timeout = { timeout: 60_000 };

it.skipIf(!fixture)(
  "answers a reset over the socket with the Sessions revoked and the position of its row, keeps the Token, runs no initialize hook and leaves no passphrase in the files",
  timeout,
  () => {
    matches(run("reset"), {
      init: "initialized",
      reply: {
        kind: "passphrase_reset",
        sessions_revoked: 2,
        generation: "initial",
      },
      positionIsLastRow: true,
      after: {
        one: "revoked",
        two: "revoked",
        token: "allowed",
        old: "invalid_passphrase",
        new: "issued",
      },
      hook: { afterInit: 1, afterReset: 1 },
      leaks: false,
    });
  },
);

it.skipIf(!fixture)(
  "refuses over the socket a reset with no Owner, a passphrase outside 12 to 1,024 characters and frames the strict decoder rejects, and changes nothing",
  timeout,
  () => {
    matches(run("refusals"), {
      noOwner: "refused owner_missing",
      tooShort: "refused invalid_passphrase",
      tooLong: "refused invalid_passphrase",
      excessProperty: "refused invalid_request",
      missingPassphrase: "refused invalid_request",
      numberPassphrase: "refused invalid_request",
      hashUnchanged: true,
      resetRows: 0,
      oldStillSignsIn: "issued",
    });
  },
);

it.skipIf(!fixture)(
  "serves provisioning one request at a time, a reset too: of two at once one is applied and one is busy",
  timeout,
  () => {
    matches(run("busy"), {
      replies: ["passphrase_reset", "refused busy"],
      signedIn: 1,
    });
  },
);
