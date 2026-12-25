import { ClientFailure, createClient, HttpRefusal } from "@todo/client-core";
import {
  BadRequest,
  Forbidden,
  NotFound,
  QueryRejected,
  RecordingBadRequest,
  RecordingConflict,
  ServiceUnavailable,
} from "@todo/contract";
import { Option, Schema } from "effect";
import {
  type AuthSelection,
  ownerLogin,
  selectedRemote,
  selectionFromConfig,
} from "./auth-recovery.ts";
import {
  type CommandHost,
  remoteName,
  selectedSession,
} from "./command-context.ts";
import {
  asCliFailure,
  CliFailure,
  type CliFailure as CliFailureType,
  invalidArgs,
} from "./output.ts";

/** Maps diagnostics and profiler client/HTTP failures to CLI exit codes and envelopes. */
export function diagnosticsFailure(
  error: unknown,
  serverUrl?: string,
  selection?: AuthSelection,
): CliFailureType {
  if (error instanceof ClientFailure && error.code === "server_required") {
    return new CliFailure(
      1,
      "server_unavailable",
      serverUrl
        ? `Could not reach the Todo server at ${serverUrl}.`
        : error.message,
    );
  }
  if (error instanceof HttpRefusal) {
    if (error.status === 400) {
      const recordingBad = Schema.decodeUnknownOption(RecordingBadRequest)(
        error.body,
      );
      if (Option.isSome(recordingBad)) {
        return new CliFailure(
          2,
          recordingBad.value.reason,
          recordingBad.value.message,
        );
      }
      const rejected = Schema.decodeUnknownOption(QueryRejected)(error.body);
      if (Option.isSome(rejected))
        return new CliFailure(2, "invalid_args", rejected.value.message);
      const bad = Schema.decodeUnknownOption(BadRequest)(error.body);
      if (Option.isSome(bad))
        return new CliFailure(2, "invalid_args", bad.value.message);
    }
    if (error.status === 403) {
      const forbidden = Schema.decodeUnknownOption(Forbidden)(error.body);
      if (Option.isSome(forbidden)) {
        if (forbidden.value.message === "owner_required") {
          return new CliFailure(
            3,
            "forbidden",
            `Owner Session required for diagnostics and profiler; sign in with ${ownerLogin(selection)}`,
          );
        }
        if (forbidden.value.message === "direct_loopback_required") {
          return new CliFailure(
            3,
            "forbidden",
            "Direct loopback connection without proxy headers is required for profiler routes.",
          );
        }
        return new CliFailure(
          3,
          "forbidden",
          forbidden.value.message || "forbidden",
        );
      }
    }
    if (error.status === 404) {
      const notFound = Schema.decodeUnknownOption(NotFound)(error.body);
      if (Option.isSome(notFound)) {
        return new CliFailure(3, "not_found", notFound.value.message);
      }
    }
    if (error.status === 409) {
      const conflict = Schema.decodeUnknownOption(RecordingConflict)(
        error.body,
      );
      if (Option.isSome(conflict)) {
        const message = conflict.value.recovery
          ? `${conflict.value.message} ${conflict.value.recovery}`
          : conflict.value.message;
        return new CliFailure(4, conflict.value.reason, message);
      }
    }
    if (error.status === 413) {
      return new CliFailure(
        2,
        "invalid_args",
        "Recording batch exceeds the 128 KiB limit.",
      );
    }
    if (error.status === 503) {
      const unavailable = Schema.decodeUnknownOption(ServiceUnavailable)(
        error.body,
      );
      if (Option.isSome(unavailable)) {
        return new CliFailure(
          1,
          unavailable.value.reason,
          unavailable.value.message,
        );
      }
    }
  }
  return asCliFailure(
    error,
    selection && selectedRemote(selection) !== undefined
      ? { ...selection, ownerOnly: true }
      : undefined,
  );
}

export type DiagnosticsSettings = Parameters<CommandHost["local"]>[0] &
  Parameters<typeof selectedSession>[1];

export type DiagnosticsOwnerScope = ReturnType<
  Awaited<
    ReturnType<ReturnType<CommandHost["local"]>["connect"]>
  >["client"]["setScope"]
>;

/** Runs an Owner-scoped diagnostics or profiler callback and maps errors cleanly. */
export async function scopedDiagnosticsOwner<A>(
  host: CommandHost,
  cfg: DiagnosticsSettings,
  run: (scope: DiagnosticsOwnerScope) => Promise<A>,
  serverUrl?: string,
): Promise<A> {
  if (serverUrl !== undefined && remoteName(cfg) !== undefined)
    throw invalidArgs(
      "--server names a server on this computer; it cannot be combined with --remote.",
    );
  const local = host.local(cfg);
  const credential = selectedSession(local.database, cfg).read();
  const client =
    serverUrl !== undefined
      ? host.connectServer
        ? host.connectServer(serverUrl)
        : createClient({
            baseUrl: serverUrl,
            ...(host.trace.observe && { observe: host.trace.observe }),
          })
      : (await local.connect()).client;
  const scope = client.setScope({ credential, profile: null });
  try {
    return await run(scope);
  } catch (error) {
    if (
      serverUrl !== undefined &&
      error instanceof ClientFailure &&
      error.code === "write_outcome_unknown"
    ) {
      try {
        await readDiagnosticsSnapshot(host, scope, false);
      } catch (probeError) {
        if (
          probeError instanceof ClientFailure &&
          probeError.code === "server_required"
        ) {
          throw diagnosticsFailure(probeError, serverUrl);
        }
      }
    }
    throw diagnosticsFailure(error, serverUrl, selectionFromConfig(cfg));
  } finally {
    client.signOut();
  }
}

/** Fetches the server diagnostics snapshot under an Owner-scoped client. */
export async function readDiagnosticsSnapshot(
  host: CommandHost,
  scope: DiagnosticsOwnerScope,
  detail: boolean,
  signal?: AbortSignal,
) {
  const { body } = await scope.request(
    (api) =>
      api.diagnostics.read({
        query: detail ? { detail: "true" } : {},
      }),
    host.trace.request(signal),
  );
  return body;
}
