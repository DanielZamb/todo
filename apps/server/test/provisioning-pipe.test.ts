import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningReply,
  parseProvisioningPipe,
  provisioningPipeName,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import type { Store } from "@todo/store";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import {
  closeFolderToOthers,
  isPrivate,
  openToOthers,
} from "../../../scripts/test-files.ts";
import { listenForProvisioning } from "../src/provisioning/listener.ts";

// ADR-0031: on Windows the pipe has a name nobody can work out, and only a private file says it.

const listen = (databasePath: string) =>
  listenForProvisioning({ databasePath } as Store, async () => ({
    kind: "refused",
    code: "owner_exists",
  }));

const ask = (path: string) =>
  new Promise<ProvisioningReply>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = connect(path);
    socket.on("error", reject);
    socket.on("connect", () =>
      socket.write(encodeProvisioningFrame({ kind: "init", profile: "work" })),
    );
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("end", () =>
      resolve(
        decodeProvisioningFrame(ProvisioningReply, Buffer.concat(chunks)),
      ),
    );
  });

it("takes only a pipe of its own form from the rendezvous file", () => {
  const name = provisioningPipeName("0123456789abcdef0123456789abcdef");
  expect(parseProvisioningPipe(name)).toBe(name);
  expect(parseProvisioningPipe(`${name}\r\n`)).toBe(name);
  for (const other of [
    "",
    provisioningPipeName("short"),
    "\\\\server\\pipe\\todo-0123456789abcdef0123456789abcdef",
    "\\\\.\\pipe\\other-0123456789abcdef0123456789abcdef",
    `${name}\\more`,
    "/tmp/todo.db.sock",
  ])
    expect(parseProvisioningPipe(other), other).toBeUndefined();
});

describe.runIf(process.platform === "win32")("the Windows pipe", () => {
  it("answers on a new random name each time, says it in a private file, and takes the file away", async () => {
    const scratch = createScratchDirectory("pipe-");
    try {
      const database = join(scratch.path, "todo.db");
      const rendezvous = provisioningSocketPath(database);
      const names: string[] = [];
      for (let start = 0; start < 2; start++) {
        const listening = await listen(database);
        try {
          expect(listening.path).toBe(rendezvous);
          expect(isPrivate(rendezvous)).toBe(true);
          const pipe = parseProvisioningPipe(readFileSync(rendezvous, "utf8"));
          if (!pipe) throw new Error("The rendezvous file names no pipe");
          names.push(pipe);
          expect(await ask(pipe)).toEqual({
            kind: "refused",
            code: "owner_exists",
          });
        } finally {
          await listening.close();
        }
        expect(readdirSync(scratch.path)).toEqual([]);
      }
      expect(new Set(names).size).toBe(2);
    } finally {
      scratch.remove();
    }
  }, 30_000);

  it("replaces what a killed server left, and leaves a newer server's file alone when it closes", async () => {
    const scratch = createScratchDirectory("pipe-stale-");
    try {
      const database = join(scratch.path, "todo.db");
      const rendezvous = provisioningSocketPath(database);
      const stale = provisioningPipeName("0".repeat(32));
      writeFileSync(rendezvous, stale);
      const listening = await listen(database);
      expect(readFileSync(rendezvous, "utf8")).not.toBe(stale);
      writeFileSync(rendezvous, stale);
      await listening.close();
      expect(readFileSync(rendezvous, "utf8")).toBe(stale);
    } finally {
      scratch.remove();
    }
  }, 30_000);

  it("refuses a folder that lets another account in, and a folder where the file should be", async () => {
    const scratch = createScratchDirectory("pipe-refused-");
    try {
      const open = join(scratch.path, "open");
      mkdirSync(open);
      openToOthers(open, 0o755);
      await expect(listen(join(open, "todo.db"))).rejects.toThrow(
        "Expected a private 0700 directory",
      );
      expect(existsSync(provisioningSocketPath(join(open, "todo.db")))).toBe(
        false,
      );
      closeFolderToOthers(open);

      const database = join(scratch.path, "todo.db");
      mkdirSync(provisioningSocketPath(database));
      await expect(listen(database)).rejects.toThrow("not a regular file");
      expect(lstatSync(provisioningSocketPath(database)).isDirectory()).toBe(
        true,
      );
    } finally {
      scratch.remove();
    }
  }, 30_000);
});
