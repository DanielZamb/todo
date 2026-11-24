import {
  ClientFailure,
  HttpRefusal,
  type RequestOptions,
  type TodoHttpApi,
} from "@todo/client-core";
import {
  type DiagnosticRunId,
  type IncomingRecordingBatch,
  type RecordingBadRequestReason,
  type RecordingCompare,
  type RecordingConflictReason,
  type RecordingExport,
  type RecordingReceipt,
  type RecordingRunList,
  type RecordingShow,
  type RecordingUnavailableReason,
  recordingRefusalRecovery,
} from "@todo/profiler";
import {
  type DesktopConnection,
  rejectedCredential,
  sessionError,
} from "./connection.ts";
import type { AdminScopeStore } from "./session-diagnostics.ts";
import type { View } from "./session-types.ts";

export type ProfilerRunId = typeof DiagnosticRunId.Type;

export type AdminScope = ReturnType<DesktopConnection["admin"]["setScope"]>;

export type ProfilerForbiddenReason =
  | "owner_required"
  | "direct_loopback_required";

export type ProfilerOpResult<T> =
  | { readonly kind: "ok"; readonly value: T }
  | {
      readonly kind: "forbidden";
      readonly reason: ProfilerForbiddenReason;
      readonly message: string;
    }
  | { readonly kind: "unauthorized"; readonly message: string }
  | { readonly kind: "not_found"; readonly message: string }
  | {
      readonly kind: "conflict";
      readonly reason?: RecordingConflictReason;
      readonly message: string;
      readonly recovery?: string;
    }
  | {
      readonly kind: "bad_request";
      readonly reason?: RecordingBadRequestReason;
      readonly message: string;
    }
  | { readonly kind: "payload_too_large"; readonly message: string }
  | {
      readonly kind: "service_unavailable";
      readonly reason?: RecordingUnavailableReason;
      readonly message: string;
    }
  | { readonly kind: "unavailable"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "stale" };

export type ProfilerSessionApi = {
  ingestProfilerBatch(
    batch: IncomingRecordingBatch,
    options?: RequestOptions & { readonly dryRun?: boolean },
  ): Promise<ProfilerOpResult<RecordingReceipt>>;
  listProfilerRuns(
    options?: RequestOptions & { readonly cursor?: number },
  ): Promise<ProfilerOpResult<RecordingRunList>>;
  showProfilerRun(
    run: ProfilerRunId,
    options?: RequestOptions,
  ): Promise<ProfilerOpResult<RecordingShow>>;
  exportProfilerRun(
    run: ProfilerRunId,
    options?: RequestOptions & { readonly cursor?: number },
  ): Promise<ProfilerOpResult<RecordingExport>>;
  compareProfilerRuns(
    before: ProfilerRunId,
    after: ProfilerRunId,
    options?: RequestOptions,
  ): Promise<ProfilerOpResult<RecordingCompare>>;
};

function bodyRecord(body: unknown): Record<string, unknown> | undefined {
  return typeof body === "object" && body !== null
    ? (body as Record<string, unknown>)
    : undefined;
}

function readBodyString(body: unknown, key: string): string | undefined {
  const record = bodyRecord(body);
  const value = record?.[key];
  return typeof value === "string" ? value : undefined;
}

function requestOptionsOnly(
  options?: RequestOptions,
): RequestOptions | undefined {
  if (!options) return undefined;
  const out: {
    signal?: AbortSignal;
    trace?: NonNullable<RequestOptions["trace"]>;
  } = {};
  if (options.signal !== undefined) out.signal = options.signal;
  if (options.trace !== undefined) out.trace = options.trace;
  return out;
}

export function classifyProfilerFailure(
  error: unknown,
  signal?: AbortSignal,
): {
  readonly authRejected: boolean;
  readonly result: ProfilerOpResult<never>;
} {
  if (
    signal?.aborted ||
    (error instanceof ClientFailure && error.code === "cancelled") ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return { authRejected: false, result: { kind: "stale" } };
  }
  if (error instanceof HttpRefusal) {
    const body = error.body;
    const message = readBodyString(body, "message") ?? error.message;
    if (error.status === 401) {
      return {
        authRejected: true,
        result: { kind: "unauthorized", message: sessionError(error) },
      };
    }
    if (error.status === 403) {
      const reason: ProfilerForbiddenReason = /loopback|proxy|forwarded/iu.test(
        message,
      )
        ? "direct_loopback_required"
        : "owner_required";
      return {
        authRejected: false,
        result: { kind: "forbidden", reason, message },
      };
    }
    if (error.status === 404) {
      return {
        authRejected: false,
        result: { kind: "not_found", message },
      };
    }
    if (error.status === 409) {
      const reason = readBodyString(body, "reason") as
        | RecordingConflictReason
        | undefined;
      const explicitRecovery = readBodyString(body, "recovery");
      const recovery =
        explicitRecovery ??
        (reason?.startsWith("admission_")
          ? recordingRefusalRecovery
          : undefined);
      return {
        authRejected: false,
        result: {
          kind: "conflict",
          ...(reason === undefined ? {} : { reason }),
          message,
          ...(recovery === undefined ? {} : { recovery }),
        },
      };
    }
    if (error.status === 400) {
      const reason = readBodyString(body, "reason") as
        | RecordingBadRequestReason
        | undefined;
      return {
        authRejected: false,
        result: {
          kind: "bad_request",
          ...(reason === undefined ? {} : { reason }),
          message,
        },
      };
    }
    if (error.status === 413) {
      return {
        authRejected: false,
        result: {
          kind: "payload_too_large",
          message:
            message || "Recording batch exceeds the 128 KiB payload limit.",
        },
      };
    }
    if (error.status === 503) {
      const reason = readBodyString(body, "reason") as
        | RecordingUnavailableReason
        | undefined;
      return {
        authRejected: false,
        result: {
          kind: "service_unavailable",
          ...(reason === undefined ? {} : { reason }),
          message,
        },
      };
    }
    return { authRejected: false, result: { kind: "error", message } };
  }
  if (rejectedCredential(error)) {
    return {
      authRejected: true,
      result: { kind: "unauthorized", message: sessionError(error) },
    };
  }
  if (error instanceof ClientFailure) {
    if (error.code === "request_too_large") {
      return {
        authRejected: false,
        result: {
          kind: "payload_too_large",
          message: "Recording batch exceeds the 128 KiB payload limit.",
        },
      };
    }
    if (error.code === "server_required") {
      return {
        authRejected: false,
        result: {
          kind: "unavailable",
          message:
            "Could not reach the Todo server. Profiler recordings are paused until connection returns.",
        },
      };
    }
  }
  return {
    authRejected: false,
    result: { kind: "error", message: sessionError(error) },
  };
}

function unavailableReason(view: View): string | undefined {
  if (view.signingOut)
    return "Profiler recordings are paused while signing out.";
  if (view.kind === "profile" && view.reconnecting) {
    return "Profiler recordings are paused while reconnecting.";
  }
  if (
    view.kind === "signedOut" ||
    view.kind === "starting" ||
    view.kind === "unavailable"
  ) {
    return "Profiler recordings are unavailable while signed out.";
  }
  return undefined;
}

export function createProfilerBridge(deps: {
  readonly getState: () => {
    readonly view: View;
    readonly connection: DesktopConnection | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
  };
  readonly adminScope: AdminScopeStore;
  readonly onCredentialRejected: () => Promise<void> | void;
}): ProfilerSessionApi {
  async function run<T>(
    invoke: (
      scope: AdminScope,
      requestOptions: RequestOptions | undefined,
    ) => Promise<{ readonly body: T }>,
    options?: RequestOptions,
  ): Promise<ProfilerOpResult<T>> {
    if (options?.signal?.aborted) return { kind: "stale" };
    const start = deps.getState();
    const blocked = unavailableReason(start.view);
    if (blocked) return { kind: "unavailable", message: blocked };
    if (!start.connection || start.credential === undefined) {
      return {
        kind: "unavailable",
        message: "Profiler recordings are unavailable while signed out.",
      };
    }

    const version = start.accessVersion;
    const conn = start.connection;
    const cred = start.credential;
    const scope = deps.adminScope.acquire(conn, cred);

    const isCurrent = () => {
      if (options?.signal?.aborted) return false;
      const now = deps.getState();
      return (
        now.accessVersion === version &&
        now.connection === conn &&
        now.credential === cred &&
        !now.view.signingOut &&
        !(now.view.kind === "profile" && now.view.reconnecting) &&
        now.view.kind !== "signedOut" &&
        now.view.kind !== "starting" &&
        now.view.kind !== "unavailable" &&
        deps.adminScope.matches(conn, cred, scope)
      );
    };

    const reqOptions = requestOptionsOnly(options);
    try {
      const reply = await invoke(scope, reqOptions);
      if (!isCurrent()) return { kind: "stale" };
      let committed = false;
      scope.commit(() => {
        committed = true;
      });
      if (!committed) return { kind: "stale" };
      return { kind: "ok", value: reply.body };
    } catch (error) {
      if (!isCurrent()) return { kind: "stale" };
      const classified = classifyProfilerFailure(error, options?.signal);
      if (classified.authRejected) {
        await deps.onCredentialRejected();
      }
      return classified.result;
    }
  }

  return {
    ingestProfilerBatch(batch, options) {
      return run(
        (scope, reqOptions) =>
          scope.request(
            (api: TodoHttpApi) =>
              api.profiler.ingest({
                query: options?.dryRun ? { dry_run: "true" } : {},
                payload: batch,
              }),
            reqOptions,
          ),
        options,
      );
    },
    listProfilerRuns(options) {
      return run(
        (scope, reqOptions) =>
          scope.request(
            (api: TodoHttpApi) =>
              api.profiler.runs({
                query:
                  options?.cursor === undefined
                    ? {}
                    : { cursor: options.cursor },
              }),
            reqOptions,
          ),
        options,
      );
    },
    showProfilerRun(runId, options) {
      return run(
        (scope, reqOptions) =>
          scope.request(
            (api: TodoHttpApi) => api.profiler.show({ params: { run: runId } }),
            reqOptions,
          ),
        options,
      );
    },
    exportProfilerRun(runId, options) {
      return run(
        (scope, reqOptions) =>
          scope.request(
            (api: TodoHttpApi) =>
              api.profiler.export({
                params: { run: runId },
                query:
                  options?.cursor === undefined
                    ? {}
                    : { cursor: options.cursor },
              }),
            reqOptions,
          ),
        options,
      );
    },
    compareProfilerRuns(before, after, options) {
      return run(
        (scope, reqOptions) =>
          scope.request(
            (api: TodoHttpApi) =>
              api.profiler.compare({ query: { before, after } }),
            reqOptions,
          ),
        options,
      );
    },
  };
}
