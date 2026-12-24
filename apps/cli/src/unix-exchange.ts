import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import {
  ClientFailure,
  RequestNotSent,
  type SocketExchange,
} from "@todo/client-core";
import { parseProvisioningPipe } from "@todo/contract/provisioning";

/** On Windows `socketPath` is a file that names the pipe. A missing or foreign one means no server is there. */
function resolveConnectPath(socketPath: string): string {
  if (process.platform !== "win32") return socketPath;
  let text: string;
  try {
    text = readFileSync(socketPath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      throw new RequestNotSent();
    throw error;
  }
  const pipe = parseProvisioningPipe(text);
  if (!pipe) throw new RequestNotSent();
  return pipe;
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
