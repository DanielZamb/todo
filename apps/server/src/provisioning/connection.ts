import type { Socket } from "node:net";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  type ProvisioningReply,
  ProvisioningRequest,
  provisioningHeaderBytes,
  provisioningPayloadLimit,
} from "@todo/contract/provisioning";

const idleMs = 5000;

export function reply(socket: Socket, result: ProvisioningReply) {
  if (!socket.destroyed)
    socket.end(encodeProvisioningFrame(result), () => socket.destroy());
}

export function acceptProvisioningFrame(
  socket: Socket,
  accept: (input: ProvisioningRequest) => void,
) {
  const header = Buffer.alloc(provisioningHeaderBytes);
  let frame: Buffer | undefined;
  let received = 0;
  let finished = false;

  function clear() {
    header.fill(0);
    frame?.fill(0);
    frame = undefined;
  }

  // Raw socket chunk, header, and frame Buffers are zeroed here on decode/close.
  // Once `decodeProvisioningFrame` parses JSON, any decoded passphrase string is
  // an immutable JSC/V8 `JSString` retained until GC (shared runtime limitation
  // across `init`, `reset-passphrase`, and HTTP `POST /auth/sessions`).

  function invalid() {
    finished = true;
    clear();
    reply(socket, { kind: "refused", code: "invalid_request" });
  }

  function dispatch() {
    if (finished) return;
    let request: ProvisioningRequest;
    try {
      if (!frame || received !== frame.length) {
        invalid();
        return;
      }
      request = decodeProvisioningFrame(ProvisioningRequest, frame);
    } catch {
      invalid();
      return;
    }
    finished = true;
    clear();
    clearTimeout(deadline);
    accept(request);
  }

  const deadline = setTimeout(() => socket.destroy(), idleMs);
  socket.on("close", () => {
    clearTimeout(deadline);
    clear();
  });
  socket.on("data", (chunk: Buffer) => {
    try {
      if (finished) return;
      let offset = 0;
      if (received < header.length) {
        const copied = chunk.copy(
          header,
          received,
          0,
          header.length - received,
        );
        received += copied;
        offset += copied;
        if (received < header.length) return;
        const length = header.readUInt32BE(0);
        if (length > provisioningPayloadLimit) {
          invalid();
          return;
        }
        frame = Buffer.alloc(header.length + length);
        header.copy(frame);
      }
      if (!frame || received + chunk.length - offset > frame.length) {
        invalid();
        return;
      }
      received += chunk.copy(frame, received, offset);
      // Windows named pipes close duplex on client half-close, so dispatch once the
      // length-prefixed frame is complete instead of waiting for EOF.
      if (process.platform === "win32" && received === frame.length) {
        dispatch();
      }
    } finally {
      chunk.fill(0);
    }
  });

  socket.once("end", dispatch);
}
