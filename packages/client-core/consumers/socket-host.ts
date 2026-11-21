import { createConnection } from "node:net";
import {
  ClientFailure,
  RequestNotSent,
  type SocketExchange,
} from "../src/index.ts";

export const unixExchange: SocketExchange = ({
  socketPath,
  frame,
  maxReplyBytes,
  signal,
}) => {
  signal.throwIfAborted();
  const socket = createConnection({ path: socketPath });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let ended = false;
    const abort = () => socket.destroy(new Error("Provisioning cancelled"));
    signal.addEventListener("abort", abort, { once: true });
    socket.setTimeout(4000, () =>
      socket.destroy(new Error("Provisioning deadline")),
    );
    socket.once("connect", () => {
      socket.write(frame.subarray(0, 2));
      socket.end(frame.subarray(2));
    });
    socket.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > maxReplyBytes) {
        socket.destroy(
          new ClientFailure(
            { code: "invalid_response", exitCode: 1 },
            "The Todo provisioning reply exceeds the frame limit.",
          ),
        );
        return;
      }
      chunks.push(chunk);
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED")
        reject(new RequestNotSent());
      else reject(error);
    });
    socket.once("end", () => {
      ended = true;
      resolve(Buffer.concat(chunks, bytes));
    });
    socket.once("close", () => {
      signal.removeEventListener("abort", abort);
      if (!ended) reject(new Error("Provisioning connection closed"));
    });
  });
};
