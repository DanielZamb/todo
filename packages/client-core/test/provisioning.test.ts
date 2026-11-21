import { expect, it } from "@effect/vitest";
import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  type ProvisioningReply,
  ProvisioningRequest,
} from "@todo/contract/provisioning";
import { createLocalClient, type SocketExchange } from "../src/index.ts";

function local(
  exchange: SocketExchange,
  databasePath = "/fixture/private/todo.db",
) {
  return createLocalClient({ databasePath, platform: "macos", exchange });
}

it("sends an actual single UTF-8 frame for the resolved database and clears the frame", async () => {
  const passphrase = crypto.randomUUID();
  let borrowed: Uint8Array | undefined;
  const client = local(async ({ socketPath, maxReplyBytes, frame }) => {
    borrowed = frame;
    expect(socketPath).toBe("/fixture/private/todo.db.sock");
    expect(maxReplyBytes).toBe(8_388_612);
    expect(new DataView(frame.buffer, frame.byteOffset).getUint32(0)).toBe(85);
    expect(frame.byteLength).toBe(89);
    const request = decodeProvisioningFrame(ProvisioningRequest, frame);
    expect(request.kind === "init" && request.profile === "café").toBe(true);
    expect(request.kind === "init" && request.passphrase === passphrase).toBe(
      true,
    );
    return encodeProvisioningFrame({ kind: "initialized" });
  });
  await expect(
    client.initialize({ profile: "café", passphrase }),
  ).resolves.toEqual({
    kind: "initialized",
  });
  expect(borrowed?.every((byte) => byte === 0)).toBe(true);
});

it.each([
  [{ kind: "initialized" }, undefined],
  [
    {
      kind: "initialized",
      operation_position: { generation: "initial", seq: 1 },
    },
    { generation: "initial", seq: 1 },
  ],
] satisfies ReadonlyArray<readonly [ProvisioningReply, unknown]>)(
  "exposes operation_position from the initialized reply %j",
  async (reply, position) => {
    const client = local(async () => encodeProvisioningFrame(reply));
    const initialized = await client.initialize({ profile: "work" });
    expect(initialized).toEqual(reply);
    expect(initialized.operation_position).toEqual(position);
  },
);

it("rejects an explicit empty Profile before exchange", async () => {
  let calls = 0;
  const client = local(async () => {
    calls++;
    return encodeProvisioningFrame({ kind: "initialized" });
  });
  await expect(client.initialize({ profile: "" })).rejects.toMatchObject({
    code: "invalid_args",
    exitCode: 2,
    message: "--profile must name a Profile",
  });
  expect(calls).toBe(0);
});

it.each([
  [
    { kind: "refused", code: "invalid_profile", reason: "empty" },
    "invalid_args",
    2,
    "--profile must name a Profile",
  ],
  [
    { kind: "refused", code: "invalid_profile", reason: "too_long" },
    "invalid_args",
    2,
    "Profile names have at most 200 characters.",
  ],
  [
    { kind: "refused", code: "invalid_passphrase" },
    "auth_required",
    3,
    "invalid or expired session",
  ],
  [
    { kind: "refused", code: "owner_exists" },
    "auth_required",
    3,
    "invalid or expired session",
  ],
  [
    { kind: "refused", code: "invalid_request" },
    "invalid_response",
    1,
    "The Todo server refused a malformed provisioning request.",
  ],
  [
    { kind: "refused", code: "storage_failed" },
    "runtime",
    1,
    "The Todo server could not store the provisioning change.",
  ],
  [
    { kind: "refused", code: "busy" },
    "runtime",
    1,
    "Another Todo provisioning request is in progress.",
  ],
] satisfies ReadonlyArray<
  readonly [ProvisioningReply, string, number, string]
>)(
  "maps a typed provisioning refusal %j",
  async (reply, code, exitCode, message) => {
    const client = local(async () => encodeProvisioningFrame(reply));
    await expect(client.initialize({ profile: "work" })).rejects.toMatchObject({
      code,
      exitCode,
      message,
    });
  },
);

it.each(["trailing", "truncated", "invalid UTF-8"])(
  "rejects a %s reply frame",
  async (fault) => {
    const good = encodeProvisioningFrame({ kind: "initialized" });
    const client = local(async () =>
      fault === "trailing"
        ? Uint8Array.of(...good, 0)
        : fault === "truncated"
          ? good.subarray(0, -1)
          : Uint8Array.of(0, 0, 0, 1, 255),
    );
    await expect(client.initialize({ profile: "work" })).rejects.toMatchObject({
      code: "invalid_response",
      exitCode: 1,
      message: "The Todo provisioning reply is malformed.",
    });
  },
);

it("does not reject a long Profile selector locally", async () => {
  const selected = local(async ({ frame }) => {
    const input = decodeProvisioningFrame(ProvisioningRequest, frame);
    expect(input.kind === "init" ? input.profile.length : null).toBe(8193);
    return encodeProvisioningFrame({ kind: "initialized" });
  });
  await expect(
    selected.initialize({ profile: "L".repeat(8193) }),
  ).resolves.toEqual({ kind: "initialized" });
});

it("keeps the macOS byte limit and its exact server_required diagnostic", async () => {
  const path = `/fixture/é${"x".repeat(85)}/d`;
  let calls = 0;
  const exchange: SocketExchange = async ({ socketPath }) => {
    calls++;
    expect(new TextEncoder().encode(socketPath).length).toBe(103);
    return encodeProvisioningFrame({ kind: "initialized" });
  };
  await expect(
    local(exchange, path).initialize({ profile: "edge" }),
  ).resolves.toEqual({ kind: "initialized" });
  await expect(
    local(exchange, `${path}e`).initialize({ profile: "edge" }),
  ).rejects.toMatchObject({
    code: "server_required",
    exitCode: 1,
    message:
      "Provisioning socket path uses 104 UTF-8 bytes. macOS requires fewer than 104 bytes.",
  });
  expect(calls).toBe(1);
});
