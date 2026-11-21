import { once } from "node:events";
import { createConnection } from "node:net";
import {
  ClientFailure,
  RequestNotSent,
  type SocketExchange,
} from "@todo/client-core";

export const unixExchange: SocketExchange = async ({
  socketPath,
  frame,
  maxReplyBytes,
  signal,
}) => {
  signal.throwIfAborted();
  const socket = createConnection({ path: socketPath, signal });
  socket.setTimeout(5000, () => {
    socket.destroy(new Error("Todo provisioning socket timed out."));
  });
  try {
    try {
      await once(socket, "connect");
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        (error.code === "ENOENT" || error.code === "ECONNREFUSED")
      )
        throw new RequestNotSent();
      throw error;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    socket.end(frame);
    for await (const chunk of socket) {
      if (!Buffer.isBuffer(chunk))
        throw new Error("Expected bytes from the Todo provisioning socket.");
      bytes += chunk.byteLength;
      if (bytes > maxReplyBytes)
        throw new ClientFailure(
          { code: "invalid_response", exitCode: 1 },
          "The Todo provisioning reply exceeds the frame limit.",
        );
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, bytes);
  } finally {
    socket.destroy();
  }
};
