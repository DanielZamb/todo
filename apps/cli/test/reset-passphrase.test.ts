import { expect, it } from "@effect/vitest";
import { CliFailure } from "../src/output.ts";
import {
  macPasswordRefused,
  parseResetInput,
  resetIsInteractive,
  resetNeedsBoth,
  resetNeedsStdin,
  resetPassphraseFlow,
  resetPassphrasesDiffer,
  resetSucceeded,
} from "../src/reset-passphrase.ts";

it("reads the macOS password from the first line and the new passphrase from the second, dropping only a trailing carriage return", () => {
  expect(parseResetInput("mac pw\nnew passphrase 123\n")).toEqual({
    account: "mac pw",
    next: "new passphrase 123",
  });
  expect(parseResetInput("mac pw\r\nnew passphrase 123\r\n")).toEqual({
    account: "mac pw",
    next: "new passphrase 123",
  });
  // Nothing is trimmed, a third line is ignored, and a missing line is empty.
  expect(parseResetInput("  mac pw \n new passphrase \nignored\n")).toEqual({
    account: "  mac pw ",
    next: " new passphrase ",
  });
  expect(parseResetInput("only one line\n")).toEqual({
    account: "only one line",
    next: "",
  });
  expect(parseResetInput("")).toEqual({ account: "", next: "" });
  expect(parseResetInput("a\r\r\nb\r")).toEqual({ account: "a\r", next: "b" });
});

it("prompts only on a terminal, without --password-stdin, and never for JSON", () => {
  const input = { isTTY: true, passwordStdin: false, format: "md" };
  expect(resetIsInteractive(input)).toBe(true);
  expect(resetIsInteractive({ ...input, isTTY: false })).toBe(false);
  expect(resetIsInteractive({ ...input, passwordStdin: true })).toBe(false);
  expect(resetIsInteractive({ ...input, format: "json" })).toBe(false);
  expect(resetIsInteractive({ ...input, format: "table" })).toBe(true);
});

const failure = (error: CliFailure) => ({
  exitCode: error.exitCode,
  code: error.code,
  message: error.message,
});

it("says each refusal in candidate 15's words and exit code", () => {
  expect(failure(resetNeedsStdin())).toEqual({
    exitCode: 2,
    code: "invalid_args",
    message:
      "pass --password-stdin with the macOS account password on the first line and the new owner passphrase on the second",
  });
  expect(failure(resetPassphrasesDiffer())).toEqual({
    exitCode: 2,
    code: "invalid_args",
    message: "the two new passphrases differ",
  });
  expect(failure(resetNeedsBoth())).toEqual({
    exitCode: 2,
    code: "invalid_args",
    message:
      "both the macOS account password and the new owner passphrase are required",
  });
  expect(failure(macPasswordRefused())).toEqual({
    exitCode: 3,
    code: "auth_required",
    message: "macOS did not accept that login password for this account",
  });
});

it("says how many Sessions were revoked, in the singular for one", () => {
  expect(resetSucceeded(0)).toBe(
    "owner passphrase reset; 0 Sessions revoked. Run todo login.\n",
  );
  expect(resetSucceeded(1)).toBe(
    "owner passphrase reset; 1 Session revoked. Run todo login.\n",
  );
  expect(resetSucceeded(2)).toBe(
    "owner passphrase reset; 2 Sessions revoked. Run todo login.\n",
  );
});

function flow(
  secrets: { account: string; next: string },
  verdict: boolean,
  revoked = 3,
) {
  const calls: string[] = [];
  const result = resetPassphraseFlow({
    secrets,
    verify: async (password) => {
      calls.push(`verify ${password}`);
      return verdict;
    },
    send: async (passphrase) => {
      calls.push(`send ${passphrase}`);
      return { sessions_revoked: revoked };
    },
  });
  return { calls, result };
}

it("proves the macOS password first and sends the new passphrase only after it", async () => {
  const ok = flow({ account: "mac pw", next: "new passphrase 123" }, true);
  expect(await ok.result).toEqual({ sessions_revoked: 3 });
  expect(ok.calls).toEqual(["verify mac pw", "send new passphrase 123"]);
});

it("sends nothing when macOS does not accept the password", async () => {
  const refused = flow({ account: "wrong", next: "new passphrase 123" }, false);
  await expect(refused.result).rejects.toMatchObject({
    exitCode: 3,
    code: "auth_required",
    message: "macOS did not accept that login password for this account",
  });
  expect(refused.calls).toEqual(["verify wrong"]);
});

it("asks for both secrets before it asks macOS anything", async () => {
  for (const secrets of [
    { account: "", next: "new passphrase 123" },
    { account: "mac pw", next: "" },
    { account: "", next: "" },
  ]) {
    const missing = flow(secrets, true);
    await expect(missing.result).rejects.toMatchObject({
      exitCode: 2,
      code: "invalid_args",
      message:
        "both the macOS account password and the new owner passphrase are required",
    });
    expect(missing.calls).toEqual([]);
  }
});

it("passes the server's refusal through untouched", async () => {
  const send = async () => {
    throw new CliFailure(3, "auth_required", "invalid or expired session");
  };
  await expect(
    resetPassphraseFlow({
      secrets: { account: "mac pw", next: "short" },
      verify: async () => true,
      send,
    }),
  ).rejects.toMatchObject({
    exitCode: 3,
    message: "invalid or expired session",
  });
});
