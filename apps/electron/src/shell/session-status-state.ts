import type { RequestOptions } from "@todo/client-core";
import type {
  CredentialInfo,
  WhoamiResult,
} from "../session/session-whoami.ts";

export type SessionStatusViewState = {
  readonly status: "idle" | "loading" | "ready" | "offline" | "error";
  readonly credential?: CredentialInfo;
  readonly error?: string;
  readonly refreshing: boolean;
};

export type SessionStatusInitialState = Partial<SessionStatusViewState>;

export function formatCredentialKind(kind: CredentialInfo["kind"]): string {
  return kind === "session" ? "Owner session" : "Access token";
}

export function formatCredentialName(
  info: Pick<CredentialInfo, "kind" | "name" | "id">,
): string {
  if (info.name !== null) return info.name;
  return info.kind === "session" ? "Interactive session" : info.id;
}

export function formatWhoamiError(
  result: Exclude<WhoamiResult, { readonly kind: "ok" }>,
): string {
  switch (result.kind) {
    case "offline":
      return result.message;
    case "stale_scope":
      return "Session state changed before credential inspection finished. Try refreshing.";
    case "aborted":
      return "Credential inspection was cancelled.";
    case "refused":
    case "failed":
      return result.message;
  }
}

export function blockedSessionStatusReason({
  offline,
  reconnecting,
  signingOut,
}: {
  readonly offline: boolean;
  readonly reconnecting: boolean;
  readonly signingOut: boolean;
}): string | undefined {
  if (signingOut) return "Session inspection is paused while signing out.";
  if (reconnecting) return "Session inspection is paused while reconnecting.";
  if (offline) {
    return "Offline (read only): reconnect to inspect active credential status.";
  }
  return undefined;
}

export function createSessionStatusController({
  readWhoami,
  initial,
}: {
  readonly readWhoami?: (options?: RequestOptions) => Promise<WhoamiResult>;
  readonly initial?: SessionStatusInitialState;
}) {
  const hasInitial = initial !== undefined;
  let state: SessionStatusViewState = {
    status: initial?.status ?? (hasInitial ? "ready" : "idle"),
    refreshing: initial?.refreshing ?? false,
    ...(initial?.credential !== undefined
      ? { credential: initial.credential }
      : {}),
    ...(initial?.error !== undefined ? { error: initial.error } : {}),
  };
  let generation = 0;
  let inFlight: AbortController | undefined;
  let blockedReason: string | undefined;
  const listeners = new Set<() => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function setState(next: SessionStatusViewState) {
    state = next;
    emit();
  }

  function abortInFlight() {
    inFlight?.abort();
    inFlight = undefined;
  }

  async function refresh() {
    if (!readWhoami) return;
    if (blockedReason !== undefined) {
      abortInFlight();
      setState({
        ...(state.credential !== undefined
          ? { credential: state.credential }
          : {}),
        status: "offline",
        error: blockedReason,
        refreshing: false,
      });
      return;
    }

    generation += 1;
    const myGeneration = generation;
    abortInFlight();
    const controller = new AbortController();
    inFlight = controller;

    setState({
      ...(state.credential !== undefined
        ? { credential: state.credential }
        : {}),
      status: state.credential !== undefined ? "ready" : "loading",
      refreshing: true,
    });

    let res: WhoamiResult;
    try {
      res = await readWhoami({ signal: controller.signal });
    } catch (error) {
      if (myGeneration !== generation || controller.signal.aborted) {
        return;
      }
      inFlight = undefined;
      setState({
        ...(state.credential !== undefined
          ? { credential: state.credential }
          : {}),
        status: "error",
        error: error instanceof Error ? error.message : String(error),
        refreshing: false,
      });
      return;
    }

    if (myGeneration !== generation || controller.signal.aborted) {
      return;
    }
    inFlight = undefined;

    if (blockedReason !== undefined) {
      setState({
        ...(state.credential !== undefined
          ? { credential: state.credential }
          : {}),
        status: "offline",
        error: blockedReason,
        refreshing: false,
      });
      return;
    }

    if (res.kind === "ok") {
      setState({
        status: "ready",
        credential: res.credential,
        refreshing: false,
      });
      return;
    }

    if (res.kind === "aborted") {
      setState({
        ...(state.credential !== undefined
          ? { credential: state.credential }
          : {}),
        status: state.credential !== undefined ? "ready" : "idle",
        ...(state.error !== undefined ? { error: state.error } : {}),
        refreshing: false,
      });
      return;
    }

    if (res.kind === "offline") {
      setState({
        ...(state.credential !== undefined
          ? { credential: state.credential }
          : {}),
        status: "offline",
        error: res.message,
        refreshing: false,
      });
      return;
    }

    setState({
      ...(state.credential !== undefined
        ? { credential: state.credential }
        : {}),
      status: "error",
      error: formatWhoamiError(res),
      refreshing: false,
    });
  }

  function setBlocked(reason: string | undefined) {
    blockedReason = reason;
    if (reason !== undefined) {
      generation += 1;
      abortInFlight();
      setState({
        ...(state.credential !== undefined
          ? { credential: state.credential }
          : {}),
        status: "offline",
        error: reason,
        refreshing: false,
      });
      return;
    }

    if (
      !hasInitial &&
      readWhoami &&
      (state.status === "idle" || state.status === "offline")
    ) {
      void refresh();
    }
  }

  function dispose() {
    generation += 1;
    abortInFlight();
    if (state.refreshing || state.status === "loading") {
      state = {
        ...(state.credential !== undefined
          ? { credential: state.credential }
          : {}),
        status: state.credential !== undefined ? "ready" : "idle",
        ...(state.error !== undefined ? { error: state.error } : {}),
        refreshing: false,
      };
    }
    listeners.clear();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    setBlocked,
    dispose,
  };
}
