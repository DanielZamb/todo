import { createHash } from "node:crypto";
import { createConnection } from "node:net";
import {
  ClientFailure,
  RequestNotSent,
  type SocketExchange,
} from "@todo/client-core";

function resolveConnectPath(socketPath: string): string {
  if (process.platform !== "win32" || socketPath.startsWith("\\\\.\\pipe\\")) {
    return socketPath;
  }
  const digest = createHash("sha256")
    .update(socketPath.toLowerCase())
    .digest("hex")
    .slice(0, 32);
  return `\\\\.\\pipe\\todo-${digest}`;
}

export const unixExchange: SocketExchange = ({
  socketPath,
  frame,
  maxReplyBytes,
  signal,
}) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const isWindows = process.platform === "win32";
    const socket = createConnection({ path: resolveConnectPath(socketPath) });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let sent = false;
    let ended = false;
    const abort = () => socket.destroy();
    signal.addEventListener("abort", abort, { once: true });
    socket.setTimeout(5000, abort);
    socket.once("connect", () => {
      sent = true;
      if (isWindows) socket.write(frame);
      else socket.end(frame);
    });
    socket.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes <= maxReplyBytes) chunks.push(chunk);
      else {
        reject(
          new ClientFailure(
            { code: "invalid_response", exitCode: 1 },
            "The Todo provisioning reply exceeds the frame limit.",
          ),
        );
        socket.destroy();
      }
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        !sent && (error.code === "ENOENT" || error.code === "ECONNREFUSED")
          ? new RequestNotSent()
          : error,
      );
    });
    socket.once("end", () => {
      ended = true;
      if (bytes === 0)
        reject(new Error("The Todo socket closed before its reply."));
      else resolve(Buffer.concat(chunks, bytes));
    });
    socket.once("close", () => {
      signal.removeEventListener("abort", abort);
      if (!ended) reject(new Error("The Todo socket closed before its reply."));
    });
  });
