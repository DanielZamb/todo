import { createConnection } from "node:net";
import {
  ClientFailure,
  RequestNotSent,
  type SocketExchange,
} from "@todo/client-core";

export const unixExchange: SocketExchange = ({
  socketPath,
  frame,
  maxReplyBytes,
  signal,
}) =>
  new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const socket = createConnection({ path: socketPath });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let sent = false;
    let ended = false;
    const abort = () => socket.destroy();
    signal.addEventListener("abort", abort, { once: true });
    socket.setTimeout(5000, abort);
    socket.once("connect", () => {
      sent = true;
      socket.end(frame);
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
