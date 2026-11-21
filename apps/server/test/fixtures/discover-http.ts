import assert from "node:assert/strict";
import { createConnection } from "node:net";
import {
  CONTRACT_MAJOR_HEADER,
  checkContractMajor,
  Health,
} from "@todo/contract";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningReply,
  type ProvisioningRequest,
} from "@todo/contract/provisioning";
import { Effect, Schema } from "effect";

export function exchange(socketPath: string) {
  const socket = createConnection(socketPath);
  socket.setTimeout(4000, () =>
    socket.destroy(new Error("Provisioning deadline")),
  );
  const response = new Promise<ProvisioningReply>((resolve, reject) => {
    const parts: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => parts.push(chunk));
    socket.once("error", reject);
    socket.once("end", () => {
      try {
        resolve(
          decodeProvisioningFrame(ProvisioningReply, Buffer.concat(parts)),
        );
      } catch (error) {
        reject(error);
      }
    });
  });
  // The caller may hold open the write side to prove half-close and admission.
  return { socket, response };
}

export function provision(socketPath: string, request: ProvisioningRequest) {
  const { socket, response } = exchange(socketPath);
  const frame = encodeProvisioningFrame(request);
  socket.end(frame, () => frame.fill(0));
  return response;
}

export async function discoverHttp(
  socketPath: string,
  fetchHealth = (port: number) =>
    fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(4000),
    }),
) {
  const endpoint = await provision(socketPath, { kind: "endpoint" });
  assert.equal(endpoint.kind, "endpoint");
  Effect.runSync(checkContractMajor(endpoint.contract_major));
  const response = await fetchHealth(endpoint.port);
  Effect.runSync(
    checkContractMajor(Number(response.headers.get(CONTRACT_MAJOR_HEADER))),
  );
  assert.equal(response.status, 200);
  const health = Schema.decodeUnknownSync(Health)(await response.json());
  assert.equal(health.contract_major, endpoint.contract_major);
  assert.equal(
    health.build,
    endpoint.build,
    "Endpoint and /health build differ",
  );
  return { endpoint, health };
}
