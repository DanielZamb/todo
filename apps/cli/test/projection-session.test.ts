import { Schema } from "effect";
import { expect, it } from "vitest";
import { printJson } from "../src/output.ts";
import { OperationPosition15 } from "../src/output-shapes.ts";
import {
  InitResponse,
  LoginResponse,
  ResetPassphraseResponse,
  StatusResponse,
  WhoamiResponse,
} from "../src/reference.ts";
import { extra, withExtras } from "./extras.ts";

// P2 56ed3610, the session family (`init`, `login`, `logout`): candidate 15 prints each through `encodeResponse`. `init`
// prints the position the server's reply carries (the rewrite adds it: candidate 15 has none), so a field the contract
// gains on the position would reach the output; it is cut to candidate 15's `generation` and `seq` like every other position.
const generated = "2030-01-01T00:00:00Z";
const position = Schema.decodeUnknownSync(Schema.Struct(InitResponse.fields))({
  generated_at: generated,
  status: "initialized",
  operation_position: { generation: "g-1", seq: 7 },
});

it("prints the position of `init` cut to its two keys, after the status", () => {
  expect(printJson(InitResponse, position)).toBe(
    `{\n  "generated_at": "${generated}",\n  "status": "initialized",\n  "operation_position": {\n    "generation": "g-1",\n    "seq": 7\n  }\n}\n`,
  );
});

it("prints the same bytes when the position, or the reply, carries an extra key", () => {
  expect(printJson(InitResponse, withExtras(position))).toBe(
    printJson(InitResponse, position),
  );
  expect(JSON.stringify(withExtras(position))).toContain(extra);
});

it("prints no position when the reply has none", () => {
  expect(
    printJson(InitResponse, { generated_at: generated, status: "initialized" }),
  ).toBe(
    `{\n  "generated_at": "${generated}",\n  "status": "initialized"\n}\n`,
  );
});

it("names the position's keys in candidate 15's list, the one every other position prints", () => {
  expect(InitResponse.fields.operation_position.schema).toBe(
    OperationPosition15,
  );
  expect(Object.keys(OperationPosition15.fields)).toEqual([
    "generation",
    "seq",
  ]);
});

it("prints the sign-in and sign-out reports in the order of their schemas", () => {
  expect(
    printJson(LoginResponse, {
      generated_at: generated,
      owner: "owner",
      profile: "default",
      expires_at: "2030-01-08T00:00:00Z",
    }),
  ).toBe(
    `{\n  "generated_at": "${generated}",\n  "owner": "owner",\n  "profile": "default",\n  "expires_at": "2030-01-08T00:00:00Z"\n}\n`,
  );
  const identity = {
    generated_at: generated,
    owner: "owner" as const,
    profile: "default",
    expires_at: "2030-01-08T00:00:00Z",
  };
  const whoamiPrinted = printJson(WhoamiResponse, identity);
  expect(whoamiPrinted).toBe(
    `{\n  "generated_at": "${generated}",\n  "owner": "owner",\n  "profile": "default",\n  "expires_at": "2030-01-08T00:00:00Z"\n}\n`,
  );
  expect(
    printJson(WhoamiResponse, {
      ...withExtras(identity),
      kind: "token",
      scope: "read-only",
      credential: "secret_must_never_print",
    } as never),
  ).toBe(whoamiPrinted);
  expect(
    printJson(StatusResponse, {
      generated_at: generated,
      status: "logged_out",
    }),
  ).toBe(`{\n  "generated_at": "${generated}",\n  "status": "logged_out"\n}\n`);
  const reset = {
    generated_at: generated,
    status: "passphrase_reset" as const,
    sessions_revoked: 2,
  };
  const resetPrinted = printJson(ResetPassphraseResponse, reset);
  expect(resetPrinted).toBe(
    `{\n  "generated_at": "${generated}",\n  "status": "passphrase_reset",\n  "sessions_revoked": 2\n}\n`,
  );
  // Candidate 15 prints no operation_position on reset-passphrase (M6-6, schema.ts:59-63).
  expect(
    printJson(ResetPassphraseResponse, {
      ...withExtras(reset),
      operation_position: { generation: "g-1", seq: 7 },
    } as never),
  ).toBe(resetPrinted);
});
