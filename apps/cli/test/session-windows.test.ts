import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { RequestNotSent } from "@todo/client-core";
import {
  provisioningPipeName,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { isPrivate, openToOthers } from "../../../scripts/test-files.ts";
import { withSessionFileLock } from "../src/session-file-lock.ts";
import { sessionFile } from "../src/session-files.ts";
import { unixExchange } from "../src/unix-exchange.ts";

const selection = { profile: "work" };

it("lets a Session be saved after the process that held the lock was killed", async () => {
  const scratch = createScratchDirectory("session-lock-");
  try {
    const module = new URL("../src/session-file-lock.ts", import.meta.url).href;
    const holder = spawn(
      process.execPath,
      [
        "--no-install",
        "-e",
        `const { withSessionFileLock } = await import(${JSON.stringify(module)});
withSessionFileLock(${JSON.stringify(scratch.path)}, () => { process.stdout.write("held"); Bun.sleepSync(60_000); });`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    await new Promise((held) => holder.stdout.once("data", held));
    expect(() => withSessionFileLock(scratch.path, () => "entered")).toThrow(
      "The Session directory is busy.",
    );
    const gone = new Promise((exited) => holder.once("exit", exited));
    holder.kill("SIGKILL");
    await gone;
    expect(withSessionFileLock(scratch.path, () => "entered")).toBe("entered");
  } finally {
    scratch.remove();
  }
}, 30_000);

describe.runIf(process.platform === "win32")("CLI files on Windows", () => {
  it("keeps a Session private, and closes a Session folder an earlier build left open", () => {
    const scratch = createScratchDirectory("session-open-");
    try {
      const database = join(scratch.path, "todo.db");
      const directory = `${database}.credentials`;
      mkdirSync(directory);
      openToOthers(directory, 0o755);
      const session = sessionFile(database, selection);
      expect(() => session.read()).toThrow();
      session.save("token-1");
      expect(isPrivate(directory)).toBe(true);
      expect(session.read()).toBe("token-1");
      session.save("token-2");
      expect(session.read()).toBe("token-2");
    } finally {
      scratch.remove();
    }
  });

  it("takes a missing, foreign or stale rendezvous file for a server that is not running", async () => {
    const scratch = createScratchDirectory("rendezvous-");
    try {
      const socketPath = provisioningSocketPath(join(scratch.path, "todo.db"));
      const exchange = () =>
        unixExchange({
          socketPath,
          frame: new Uint8Array([0, 0, 0, 0]),
          maxReplyBytes: 1024,
          signal: AbortSignal.timeout(10_000),
        });
      await expect(exchange()).rejects.toBeInstanceOf(RequestNotSent);
      for (const text of [
        "",
        "\\\\server\\pipe\\todo-0123456789abcdef0123456789abcdef",
        provisioningPipeName("f".repeat(32)),
      ]) {
        writeFileSync(socketPath, text);
        await expect(exchange(), text).rejects.toBeInstanceOf(RequestNotSent);
      }
    } finally {
      scratch.remove();
    }
  }, 30_000);
});
