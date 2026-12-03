import {
  decodeProvisioningFrame,
  encodeProvisioningFrame,
  type ProvisioningRequest,
  provisioningHeaderBytes,
  provisioningPayloadLimit,
  provisioningSocketPath,
} from "@todo/contract/provisioning";
import type { Schema } from "effect";
import { operationLifetime, untilAbort } from "./cancellation.ts";
import {
  ClientFailure,
  invalidArgs,
  invalidResponse,
  RequestNotSent,
  serverRequired,
  unknownWriteOutcome,
} from "./failures.ts";
import type { HttpHost } from "./http.ts";
import {
  observeAsync,
  type RequestObserver,
  type RequestOptions,
  type SpanObserver,
  startSpan,
} from "./observation.ts";

export type SocketExchange = (request: {
  readonly socketPath: string;
  readonly frame: Uint8Array;
  readonly maxReplyBytes: number;
  readonly signal: AbortSignal;
}) => Promise<Uint8Array>;

export type LocalClientOptions = {
  /** The absolute TODO_DB path resolved by the host for server startup. */
  readonly databasePath: string;
  readonly platform: "macos" | "other";
  readonly exchange: SocketExchange;
  readonly http?: HttpHost;
  readonly observe?: SpanObserver;
  readonly observeRequest?: RequestObserver;
};

export class SocketUnavailable extends ClientFailure {
  constructor() {
    super(
      { code: "server_required", exitCode: 1 },
      "Could not reach the Todo server.",
    );
  }
}

const maxReplyBytes = provisioningHeaderBytes + provisioningPayloadLimit;

const isProvisioningWrite = (message: ProvisioningRequest) =>
  message.kind === "init" || message.kind === "reset-passphrase";

const absoluteDatabasePath = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u;

export function localSocket({
  databasePath,
  platform,
  exchange,
  observe,
}: LocalClientOptions) {
  if (!absoluteDatabasePath.test(databasePath))
    throw invalidArgs("TODO_DB must be absolute.");
  const socketPath = provisioningSocketPath(databasePath);
  const bytes = new TextEncoder().encode(socketPath).byteLength;
  return async function request<Reply>(
    message: ProvisioningRequest,
    schema: Schema.ConstraintDecoder<Reply>,
    options: RequestOptions,
  ): Promise<Reply> {
    if (platform === "macos" && bytes >= 104)
      throw serverRequired(
        `Provisioning socket path uses ${bytes} UTF-8 bytes. macOS requires fewer than 104 bytes.`,
      );
    const lifetime = operationLifetime(undefined, options.signal);
    let frame: Uint8Array | undefined;
    try {
      lifetime.assertCurrent();
      try {
        frame = encodeProvisioningFrame(message);
      } catch {
        throw invalidArgs(
          "The Todo provisioning request exceeds the frame limit.",
        );
      }
      let response: Uint8Array;
      try {
        const request = {
          socketPath,
          frame,
          maxReplyBytes,
          signal: lifetime.signal,
        };
        response = await observeAsync(
          () => untilAbort(exchange(request), lifetime.signal),
          startSpan(observe, options.trace, "ipc", lifetime.signal),
        );
      } catch (error) {
        if (error instanceof RequestNotSent) throw new SocketUnavailable();
        if (isProvisioningWrite(message) && lifetime.signal.aborted)
          throw unknownWriteOutcome();
        lifetime.assertCurrent();
        if (error instanceof ClientFailure) throw error;
        if (isProvisioningWrite(message)) throw unknownWriteOutcome();
        throw serverRequired();
      }
      if (isProvisioningWrite(message) && lifetime.signal.aborted)
        throw unknownWriteOutcome();
      lifetime.assertCurrent();
      try {
        return decodeProvisioningFrame(schema, response);
      } catch {
        throw invalidResponse("The Todo provisioning reply is malformed.");
      }
    } finally {
      frame?.fill(0);
      lifetime.close();
    }
  };
}
