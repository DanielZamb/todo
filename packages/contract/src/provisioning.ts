import { Schema } from "effect";
import { operationPositionField } from "./history/position.ts";

export const provisioningHeaderBytes = 4;
export const provisioningPayloadLimit = 8 * 1024 * 1024;

export function provisioningSocketPath(resolvedDatabasePath: string): string {
  return `${resolvedDatabasePath}.sock`;
}

/**
 * Windows has no socket file, and any account may create a pipe of a name it knows and be handed the passphrase. So the
 * server makes up a new pipe name each time it starts and writes it to `provisioningSocketPath`, which only the
 * Owner's account can read or write (ADR-0031).
 */
export function provisioningPipeName(random: string): string {
  return `\\\\.\\pipe\\todo-${random}`;
}

/** The pipe named by the text of the rendezvous file, or `undefined` when it names none of ours. */
export function parseProvisioningPipe(text: string): string | undefined {
  const name = text.trim();
  return /^\\\\\.\\pipe\\todo-[0-9a-f]{32}$/u.test(name) ? name : undefined;
}

export const ProvisioningInit = Schema.Struct({
  kind: Schema.Literal("init"),
  profile: Schema.String,
  passphrase: Schema.optionalKey(Schema.String),
});
export type ProvisioningInit = typeof ProvisioningInit.Type;

/**
 * Replaces the Owner's passphrase and revokes every Session. The server holds
 * no check of who sent it beyond the socket's own permissions; the CLI proves
 * the macOS account password before it sends this.
 */
export const ProvisioningReset = Schema.Struct({
  kind: Schema.Literal("reset-passphrase"),
  passphrase: Schema.String,
});
export type ProvisioningReset = typeof ProvisioningReset.Type;

export const ProvisioningRequest = Schema.Union([
  ProvisioningInit,
  ProvisioningReset,
  Schema.Struct({ kind: Schema.Literal("endpoint") }),
]);
export type ProvisioningRequest = typeof ProvisioningRequest.Type;

export const ProvisioningEndpoint = Schema.Struct({
  kind: Schema.Literal("endpoint"),
  port: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(65535),
  ),
  build: Schema.NonEmptyString,
  contract_major: Schema.Int,
});
export type ProvisioningEndpoint = typeof ProvisioningEndpoint.Type;

export const ProvisioningReply = Schema.Union([
  ProvisioningEndpoint,
  Schema.Struct({
    kind: Schema.Literal("initialized"),
    ...operationPositionField,
  }),
  Schema.Struct({
    kind: Schema.Literal("passphrase_reset"),
    sessions_revoked: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    ...operationPositionField,
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    code: Schema.Literals([
      "invalid_request",
      "invalid_passphrase",
      "owner_exists",
      "owner_missing",
      "storage_failed",
      "busy",
    ]),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    code: Schema.Literal("invalid_profile"),
    reason: Schema.Literals(["empty", "too_long"]),
  }),
]);
export type ProvisioningReply = typeof ProvisioningReply.Type;

export function encodeProvisioningFrame(
  message: ProvisioningRequest | ProvisioningReply,
): Uint8Array {
  const payload = new TextEncoder().encode(JSON.stringify(message));
  try {
    if (payload.byteLength > provisioningPayloadLimit)
      throw new Error("Provisioning payload exceeds the byte limit");
    const frame = new Uint8Array(provisioningHeaderBytes + payload.byteLength);
    new DataView(frame.buffer).setUint32(0, payload.byteLength);
    frame.set(payload, provisioningHeaderBytes);
    return frame;
  } finally {
    payload.fill(0);
  }
}

export function decodeProvisioningFrame<
  S extends Schema.ConstraintDecoder<unknown>,
>(schema: S, frame: Uint8Array): S["Type"] {
  if (frame.byteLength < provisioningHeaderBytes)
    throw new Error("Incomplete provisioning header");
  const length = new DataView(
    frame.buffer,
    frame.byteOffset,
    frame.byteLength,
  ).getUint32(0);
  if (
    length > provisioningPayloadLimit ||
    frame.byteLength !== provisioningHeaderBytes + length
  ) {
    throw new Error("Invalid provisioning frame length");
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    frame.subarray(provisioningHeaderBytes),
  );
  const value: unknown = JSON.parse(text);
  return Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(value);
}
