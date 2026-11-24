import { expect, it } from "@effect/vitest";
import { ClientFailure } from "@todo/client-core";
import { renderFailure } from "../src/failure-output.ts";
import { asCliFailure } from "../src/output.ts";

// How a managed-server failure leaves `todo server …` (P2 36eba94c): the exit code and the code come from the failure itself.
it.each([
  [{ code: "real_home_refused", exitCode: 1 }, 1],
  [{ code: "managed_server_refused", exitCode: 1 }, 1],
  [{ code: "managed_server_failed", exitCode: 1 }, 1],
  [{ code: "invalid_args", exitCode: 2 }, 2],
] as const)("exits %j with %d", (details, exitCode) => {
  const failure = asCliFailure(new ClientFailure(details, "a message"));
  expect(failure.exitCode).toBe(exitCode);
  expect(failure.code).toBe(details.code);
  expect(failure.message).toBe("a message");
});

it("prints a refusal's own sentence in the error envelope", () => {
  const failure = asCliFailure(
    new ClientFailure(
      { code: "managed_server_refused", exitCode: 1 },
      "The managed server isn't installed into your own home folder yet. That comes with the switch to this app, and only you can decide when that happens.",
    ),
  );
  const text = renderFailure(failure, "json");
  expect(JSON.parse(text)).toMatchObject({
    code: "managed_server_refused",
    message:
      "The managed server isn't installed into your own home folder yet. That comes with the switch to this app, and only you can decide when that happens.",
    exit_code: 1,
  });
});
