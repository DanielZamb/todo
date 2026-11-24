import { userInfo } from "node:os";
import { afterEach, expect, it, vi } from "@effect/vitest";
import {
  makeVerifyMacPassword,
  type VerifierChild,
  verifierTimeoutMs,
} from "../src/macos-password.ts";

// Every test here injects the platform and the spawner, and checks the argv and what is written to stdin against a fake.
// None of them starts the real /usr/bin/dscl: a failed authentication against Directory Services is an event on the
// owner's system, whatever account it names.

type Fake = {
  readonly child: VerifierChild;
  readonly calls: {
    command: string;
    args: readonly string[];
    options: unknown;
  }[];
  readonly written: string[];
  readonly kills: string[];
  readonly stdinErrorListeners: () => number;
  emitExit(code: number | null): void;
  emitError(): void;
};

function harness(platform: NodeJS.Platform = "darwin") {
  const calls: Fake["calls"] = [];
  const written: string[] = [];
  const kills: string[] = [];
  const handlers: {
    error: (() => void)[];
    exit: ((code: number | null) => void)[];
  } = {
    error: [],
    exit: [],
  };
  let stdinErrors = 0;
  const child: VerifierChild = {
    stdin: {
      end: (chunk) => written.push(chunk),
      on: () => {
        stdinErrors++;
      },
    },
    on: ((event: "error" | "exit", listener: never) => {
      (handlers[event] as unknown[]).push(listener);
    }) as VerifierChild["on"],
    kill: (signal) => kills.push(signal),
  };
  const verify = makeVerifyMacPassword({
    platform,
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return child;
    },
    timeoutMs: verifierTimeoutMs,
  });
  const fake: Fake = {
    child,
    calls,
    written,
    kills,
    stdinErrorListeners: () => stdinErrors,
    emitExit: (code) => {
      for (const listener of handlers.exit) listener(code);
    },
    emitError: () => {
      for (const listener of handlers.error) listener();
    },
  };
  return { verify, fake };
}

afterEach(() => {
  vi.useRealTimers();
});

it("refuses without asking when the platform is not macOS, the password is empty, or it has a line break", async () => {
  for (const [platform, password] of [
    ["linux", "secret"],
    ["win32", "secret"],
    ["darwin", ""],
    ["darwin", "two\nlines"],
    ["darwin", "\n"],
  ] as const) {
    const { verify, fake } = harness(platform);
    expect(await verify(password, "alice")).toBe(false);
    expect(fake.calls).toEqual([]);
  }
});

it("asks dscl about the account with the password on stdin only, never in argv", async () => {
  const { verify, fake } = harness();
  const answer = verify("correct horse", "alice");
  expect(fake.calls).toEqual([
    {
      command: "/usr/bin/dscl",
      args: [".", "-authonly", "alice"],
      options: { detached: true, stdio: ["pipe", "ignore", "ignore"] },
    },
  ]);
  expect(JSON.stringify(fake.calls)).not.toContain("correct horse");
  expect(fake.written).toEqual(["correct horse\n"]);
  expect(fake.stdinErrorListeners()).toBe(1);
  fake.emitExit(0);
  expect(await answer).toBe(true);
});

it("takes the account running Todo when none is named", async () => {
  const { verify, fake } = harness();
  const answer = verify("secret");
  expect(fake.calls[0]?.args).toEqual([".", "-authonly", userInfo().username]);
  fake.emitExit(0);
  await answer;
});

it("says yes only for exit code 0", async () => {
  for (const [code, expected] of [
    [0, true],
    [1, false],
    [14, false],
    [null, false],
  ] as const) {
    const { verify, fake } = harness();
    const answer = verify("secret", "alice");
    fake.emitExit(code);
    expect(await answer).toBe(expected);
  }
});

it("says no when dscl cannot be started", async () => {
  const { verify, fake } = harness();
  const answer = verify("secret", "alice");
  fake.emitError();
  expect(await answer).toBe(false);
});

it("kills dscl after fifteen seconds and not before, and the exit then ends the question", async () => {
  vi.useFakeTimers();
  const { verify, fake } = harness();
  const answer = verify("secret", "alice");
  vi.advanceTimersByTime(14_999);
  expect(fake.kills).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(fake.kills).toEqual(["SIGKILL"]);
  fake.emitExit(null);
  expect(await answer).toBe(false);
});

it("stops the timer once dscl answered, so a late clock kills nothing", async () => {
  vi.useFakeTimers();
  const { verify, fake } = harness();
  const answer = verify("secret", "alice");
  fake.emitExit(0);
  expect(await answer).toBe(true);
  vi.advanceTimersByTime(60_000);
  expect(fake.kills).toEqual([]);
});
