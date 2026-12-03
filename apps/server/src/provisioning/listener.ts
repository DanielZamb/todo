// net.Server.close() unlinks its bound path. Bind inside a private directory and publish a separate hardlink.
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { dirname, join } from "node:path";
import {
  type ProvisioningEndpoint,
  type ProvisioningInit,
  type ProvisioningReply,
  type ProvisioningReset,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import type { Store } from "@todo/store";
import { acceptProvisioningFrame, reply } from "./connection.ts";

type Identity = Pick<BigIntStats, "dev" | "ino">;
const sameInode = (a: Identity | undefined, b: Identity) =>
  a?.dev === b.dev && a.ino === b.ino;
const stat = (path: string) =>
  lstatSync(path, { bigint: true, throwIfNoEntry: false });

const hasCode = (error: unknown, code: string) =>
  error instanceof Error && "code" in error && error.code === code;

function windowsNamedPipePath(socketPath: string): string {
  const digest = createHash("sha256")
    .update(socketPath.toLowerCase())
    .digest("hex")
    .slice(0, 32);
  return `\\\\.\\pipe\\todo-${digest}`;
}

function checkSocketLength(path: string) {
  const bytes = Buffer.byteLength(path, "utf8");
  if (process.platform === "darwin" && bytes >= 104) {
    throw new Error(
      `Provisioning socket path uses ${bytes} UTF-8 bytes. macOS requires fewer than 104 bytes.`,
    );
  }
}

export function stageCandidates(databasePath: string) {
  const directory = dirname(databasePath);
  // Four characters plus "/s" fit even when the database name is one byte.
  return Array.from({ length: 16 }, (_, index) =>
    join(
      directory,
      createHash("sha256")
        .update(databasePath)
        .update("\0")
        .update(String(index))
        .digest()
        .subarray(0, 3)
        .toString("base64url"),
    ),
  );
}

function reserveStage(candidates: readonly string[]) {
  for (const path of candidates) {
    try {
      mkdirSync(path, { mode: 0o700 });
      const identity = stat(path);
      if (!identity)
        throw new Error("Provisioning staging directory disappeared");
      return { path, identity };
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
    }
  }
  throw new Error(
    `Provisioning staging paths are occupied: ${candidates.join(", ")}`,
  );
}

function privateDirectory(entry: BigIntStats | undefined, uid: bigint) {
  return (
    entry?.isDirectory() &&
    entry.uid === uid &&
    (entry.mode & 0o7777n) === 0o700n
  );
}

export function matchesStagedSocket(
  bound:
    | Pick<BigIntStats, "dev" | "ino" | "mode" | "uid" | "isSocket">
    | undefined,
  published: Identity,
  uid: bigint,
) {
  return (
    bound?.isSocket() === true &&
    bound.uid === uid &&
    (bound.mode & 0o7777n) === 0o600n &&
    sameInode(bound, published)
  );
}

function recoverSocket(
  path: string,
  stagePaths: readonly string[],
  uid: bigint,
) {
  const entry = stat(path);
  if (!entry) return;
  if (!entry.isSocket() || entry.uid !== uid) {
    const kind = entry.isSocket()
      ? "socket with a different owner"
      : entry.isSymbolicLink()
        ? "symlink"
        : entry.isDirectory()
          ? "directory"
          : entry.isFile()
            ? "regular file"
            : "unsupported file type";
    throw new Error(`Refusing provisioning path ${path}: ${kind}.`);
  }
  for (const stage of stagePaths) {
    if (!privateDirectory(stat(stage), uid)) continue;
    const bound = join(stage, "s");
    if (!matchesStagedSocket(stat(bound), entry, uid)) continue;
    unlinkSync(bound);
    try {
      rmdirSync(stage);
    } catch (error) {
      if (!hasCode(error, "ENOTEMPTY")) throw error;
    }
    break;
  }
  unlinkSync(path);
}

export async function listenForProvisioning(
  store: Store,
  provision: (
    input: ProvisioningInit | ProvisioningReset,
  ) => Promise<ProvisioningReply>,
  endpoint?: () => Promise<ProvisioningEndpoint | undefined>,
) {
  const path = provisioningSocketPath(store.databasePath);
  checkSocketLength(path);
  const isWindows = process.platform === "win32";
  const uid = BigInt(process.getuid?.() ?? -1);
  if (isWindows) {
    if (!stat(dirname(path))?.isDirectory())
      throw new Error("Expected a private directory for provisioning");
  } else if (!privateDirectory(stat(dirname(path)), uid)) {
    throw new Error("Expected a private 0700 directory for provisioning");
  }

  const candidates = isWindows ? [] : stageCandidates(store.databasePath);
  if (!isWindows) recoverSocket(path, candidates, uid);
  const staging = isWindows ? undefined : reserveStage(candidates);
  const stagedSocket = staging
    ? join(staging.path, "s")
    : windowsNamedPipePath(path);
  const sockets = new Set<Socket>();
  const decoding = new Set<Socket>();
  let operation: Promise<void> | undefined;
  let published: Identity | undefined;
  let closing: Promise<void> | undefined;
  const server = createServer({ allowHalfOpen: !isWindows }, (socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      sockets.delete(socket);
      decoding.delete(socket);
    });
    if (closing || (!endpoint && (decoding.size || operation))) {
      reply(socket, { kind: "refused", code: "busy" });
      return;
    }
    decoding.add(socket);
    acceptProvisioningFrame(socket, (request) => {
      const first = decoding.values().next().value === socket;
      decoding.delete(socket);
      const busy = { kind: "refused", code: "busy" } as const;
      if (request.kind === "endpoint") {
        if (!endpoint)
          reply(socket, { kind: "refused", code: "invalid_request" });
        else
          void endpoint().then(
            (address) => {
              if (address) reply(socket, address);
              else socket.destroy();
            },
            () => socket.destroy(),
          );
        return;
      }
      if (closing || !first || operation) {
        reply(socket, busy);
        return;
      }
      operation = provision(request)
        .then(
          (result) => reply(socket, result),
          () => reply(socket, { kind: "refused", code: "storage_failed" }),
        )
        .finally(() => {
          operation = undefined;
        });
    });
  });

  const close = () => {
    closing ??= (async () => {
      try {
        if (published && sameInode(stat(path), published)) unlinkSync(path);
      } finally {
        for (const socket of sockets) socket.destroy();
        try {
          if (server.listening)
            await new Promise<void>((resolve, reject) =>
              server.close((error) => (error ? reject(error) : resolve())),
            );
          await operation;
        } finally {
          if (staging && sameInode(stat(staging.path), staging.identity))
            rmdirSync(staging.path);
        }
      }
    })();
    return closing;
  };

  try {
    if (!isWindows) checkSocketLength(stagedSocket);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(stagedSocket, () => {
        server.off("error", reject);
        resolve();
      });
    });
    if (!isWindows) {
      const inode = stat(stagedSocket);
      if (!inode?.isSocket() || inode.uid !== uid)
        throw new Error("Expected an owned provisioning socket");
      chmodSync(stagedSocket, 0o600);
      linkSync(stagedSocket, path);
      published = inode;
    }
    return { path: isWindows ? stagedSocket : path, close };
  } catch (error) {
    await close();
    throw error;
  }
}
