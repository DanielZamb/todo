import assert from "node:assert/strict";
import { constants } from "node:fs";
import { connect } from "node:net";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  ProvisioningReply,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import { createLocalClient, type LocalClientOptions } from "../src/index.ts";
import { unixExchange } from "./socket-host.ts";

export const local = (
  databasePath: string,
  overrides: Partial<Pick<LocalClientOptions, "http" | "exchange">> = {},
) =>
  createLocalClient({
    databasePath,
    platform: "macos",
    exchange: unixExchange,
    ...overrides,
  });

export async function proveInvalidFrames(
  databasePath: string,
  passphrase: string,
) {
  for (const fault of ["trailing", "truncated"] as const) {
    const malformed = local(databasePath, {
      exchange: async (request) => {
        const frame =
          fault === "trailing"
            ? Uint8Array.of(...request.frame, 32)
            : request.frame.subarray(0, -1);
        try {
          return await unixExchange({ ...request, frame });
        } finally {
          frame.fill(0);
        }
      },
    });
    await assert.rejects(malformed.initialize({ profile: fault, passphrase }), {
      code: "invalid_response",
      message: "The Todo server refused a malformed provisioning request.",
    });
  }
}

export async function proveIndependentEndpoint(
  databasePath: string,
  port: number,
) {
  const init = connect(provisioningSocketPath(databasePath));
  const frame = encodeProvisioningFrame({ kind: "init", profile: "held" });
  let gotReply = false;
  const response = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    init.once("error", reject);
    init.on("data", (part: Buffer) => {
      gotReply = true;
      chunks.push(part);
    });
    init.once("end", () => resolve(Buffer.concat(chunks)));
  });
  void response.catch(() => {});
  try {
    await new Promise<void>((resolve, reject) => {
      init.once("error", reject);
      init.once("connect", () =>
        init.write(frame, (error) => (error ? reject(error) : resolve())),
      );
    });
    const fresh = local(databasePath);
    const discovery = await fresh.connect();
    assert.equal(discovery.endpoint.port, port);
    assert.equal(gotReply, false);
    await assert.rejects(fresh.initialize({ profile: "second-init" }), {
      code: "runtime",
      exitCode: 1,
      message: "Another Todo provisioning request is in progress.",
    });
    assert.equal(gotReply, false);
    init.end();
    assert.deepEqual(
      decodeProvisioningFrame(ProvisioningReply, await response),
      {
        kind: "initialized",
      },
    );
  } finally {
    init.destroy();
    frame.fill(0);
  }
}

export const privateMode =
  constants.S_IRWXU | constants.S_IRWXG | constants.S_IRWXO;
