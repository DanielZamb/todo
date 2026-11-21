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
  initialize: (input: ProvisioningRequest) => Promise<ProvisioningReply>,
  pending: (operation: Promise<void>) => void,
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

  function invalid() {
    finished = true;
    clear();
    reply(socket, { kind: "refused", code: "invalid_request" });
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
    } finally {
      chunk.fill(0);
    }
  });

  socket.once("end", () => {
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
    pending(
      initialize(request).then(
        (result) => reply(socket, result),
        () => reply(socket, { kind: "refused", code: "storage_failed" }),
      ),
    );
  });
}
