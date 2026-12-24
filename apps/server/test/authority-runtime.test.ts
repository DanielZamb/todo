import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningReply,
} from "@todo/contract/provisioning";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const fixture = process.env.TODO_AUTH_RUNTIME_FIXTURE;
const server = process.env.TODO_AUTH_LISTENER_FIXTURE;

async function profileOnly(socketPath: string) {
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    socket.setTimeout(3000, () => socket.destroy(new Error("Init timed out")));
    socket.on("error", reject);
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("connect", () =>
      socket.end(encodeProvisioningFrame({ kind: "init", profile: "scratch" })),
    );
    socket.on("end", () => {
      try {
        resolve(
          decodeProvisioningFrame(ProvisioningReply, Buffer.concat(chunks)),
        );
      } catch (error) {
        reject(error);
      }
    });
  });
}

function launch(executable: string, args: readonly string[], home: string) {
  const child = spawn(executable, args, {
    env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: home },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  let stdout = "";
  let announce: (text: string | null) => void = () => undefined;
  const ready = new Promise<string | null>((resolve) => {
    announce = resolve;
  });
  child.stdout.on("data", (data) => {
    stdout += data.toString();
    const line = stdout.indexOf("\n");
    if (line >= 0) announce(stdout.slice(0, line));
  });
  child.stderr.on("data", (data) => {
    stderr += data.toString();
  });
  const exit = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
  }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      announce(null);
      resolve({ code, signal, stdout, stderr });
    });
  });
  return { child, ready, exit };
}

describe.skipIf(!fixture || !server)(
  "packaged provisioning and authority",
  () => {
    let scratch: ReturnType<typeof createScratchDirectory>;
    let home: string;
    beforeEach(() => {
      scratch = createScratchDirectory("a7-");
      home = realpathSync(scratch.path);
      chmodSync(home, 0o700);
    });
    afterEach(() => scratch?.remove());

    it("drives live Unix provisioning, HTTP credential authority, transactions and public positions", () => {
      if (!fixture) throw new Error("Expected compiled authority fixture");
      const node = process.env.TODO_AUTH_PROOF_NODE;
      if (!node) throw new Error("Expected Node proof executable");
      const secret = randomBytes(24).toString("hex");
      const result = spawnSync(fixture, [], {
        cwd: home,
        env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: home },
        encoding: "utf8",
        input: secret + "\n",
        timeout: 50_000,
      });
      expect(result.signal).toBeNull();
      expect(result.error).toBeUndefined();
      expect(result.stderr.includes(secret)).toBe(false);
      expect(result.stdout.includes(secret)).toBe(false);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const cases = result.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(cases).toContainEqual({ case: "generation", private_reset: true });
      expect(cases).toContainEqual({
        case: "provisioning",
        socket_bytes: [103, 104],
        engine: "3.54.1",
      });
      expect(cases).toContainEqual({
        case: "credentials",
        locked_after: 10,
        session_days: 7,
      });
    }, 60_000);

    it("reacquires a killed server's database and reclaims its two socket names", async () => {
      if (!server) throw new Error("Expected compiled listener fixture");
      const directory = join(home, "db");
      mkdirSync(directory, { mode: 0o700 });
      const database = join(directory, "d");
      const socket = database + ".sock";
      const ready = JSON.stringify({ socket, engine: "3.54.1" });
      const stages = () =>
        readdirSync(directory).filter(
          (name) => name.length === 4 && /^[\w-]+$/.test(name),
        );
      let running = launch(server, [database], home);
      try {
        expect(await running.ready).toBe(ready);
        const firstInode = lstatSync(socket).ino;
        const contender = launch(server, [database], home);
        try {
          expect(await contender.exit).toEqual({
            code: 78,
            signal: null,
            stdout: "",
            stderr: "todo-server: Another Todo server owns this database\n",
          });
        } finally {
          if (contender.child.exitCode === null)
            contender.child.kill("SIGTERM");
          await contender.exit;
        }
        expect(lstatSync(socket).ino).toBe(firstInode);
        for (let count = 0; count < 2; count++) {
          expect(stages()).toHaveLength(1);
          expect(await profileOnly(socket)).toEqual({ kind: "initialized" });
          running.child.kill("SIGKILL");
          expect((await running.exit).signal).toBe("SIGKILL");
          running = launch(server, [database], home);
          expect(await running.ready).toBe(ready);
        }
        expect(await profileOnly(socket)).toEqual({ kind: "initialized" });
      } finally {
        if (
          running.child.exitCode === null &&
          running.child.signalCode === null
        )
          running.child.kill("SIGTERM");
        await running.exit;
      }
      expect((await running.exit).code).toBe(0);
      expect(stages()).toEqual([]);
      expect(lstatSync(socket, { throwIfNoEntry: false })).toBeUndefined();
    });
  },
);
