import { expect, it } from "@effect/vitest";
import { describeAuthRejection } from "../src/index.ts";

it("says what was tried, why it was refused and who tried it", () => {
  expect(
    describeAuthRejection({
      action: "mutate",
      detail: "write_scope",
      actor_kind: "token",
      actor_label: "reader",
    }),
  ).toEqual({
    attempt: "Write",
    reason: "Read-only credential",
    who: "Token reader",
  });
  expect(
    describeAuthRejection({
      action: "signIn",
      detail: "invalid_passphrase",
      actor_kind: "anonymous",
    }),
  ).toEqual({
    attempt: "Sign in",
    reason: "Wrong passphrase",
    who: "Unknown caller",
  });
});
