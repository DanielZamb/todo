import { ClientFailure, type RequestOptions } from "@todo/client-core";
import { CONTRACT_MAJOR } from "@todo/contract";
import { type DesktopConnection, profilesCall } from "./connection.ts";
import type { AdminScopeStore } from "./session-diagnostics.ts";
import type { AdminScope } from "./session-tokens.ts";
import type { View } from "./session-types.ts";

export type CompatibilityCheckResult =
  | {
      readonly kind: "compatible";
      readonly origin: string;
      readonly contractMajor: number;
      readonly profileCount: number;
    }
  | {
      readonly kind: "incompatible";
      readonly origin: string;
      readonly message: string;
    }
  | {
      readonly kind: "unreachable";
      readonly origin: string;
      readonly message: string;
    }
  | { readonly kind: "aborted" };

/** Validates an active profiles directory reply against the client contract major. */
export function evaluateProfilesCompatibility(
  origin: string,
  payload: unknown,
): CompatibilityCheckResult {
  if (!Array.isArray(payload)) {
    return {
      kind: "incompatible",
      origin,
      message: "Server reply was malformed.",
    };
  }
  return {
    kind: "compatible",
    origin,
    contractMajor: CONTRACT_MAJOR,
    profileCount: payload.length,
  };
}

/** Classifies transport, contract mismatch, or cancellation failures from compatibility checks. */
export function classifyCompatibilityError(
  origin: string,
  error: unknown,
  signal?: AbortSignal,
): CompatibilityCheckResult {
  if (
    signal?.aborted ||
    (error instanceof ClientFailure &&
      (error.code === "cancelled" || error.code === "stale_scope")) ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return { kind: "aborted" };
  }
  if (
    error instanceof ClientFailure &&
    (error.code === "incompatible_contract" ||
      error.code === "invalid_response")
  ) {
    return { kind: "incompatible", origin, message: error.message };
  }
  return {
    kind: "unreachable",
    origin,
    message:
      error instanceof Error
        ? error.message
        : "Could not reach the configured Todo server.",
  };
}

/** Creates an origin-pinned, session-fenced compatibility bridge using the claimed profiles directory call. */
export function createCompatibilityBridge(deps: {
  readonly getState: () => {
    readonly view: View;
    readonly connection: DesktopConnection | undefined;
    readonly credential: string | undefined;
    readonly accessVersion: number;
  };
  readonly adminScope: AdminScopeStore;
}) {
  return {
    getEndpointOrigin(): string | undefined {
      return deps.getState().connection?.endpoint.origin;
    },
    async checkCompatibility(
      requestedOrigin?: string,
      options?: RequestOptions,
    ): Promise<CompatibilityCheckResult> {
      if (options?.signal?.aborted) return { kind: "aborted" };
      const before = deps.getState();
      if (
        !before.connection ||
        before.credential === undefined ||
        before.view.signingOut
      ) {
        return {
          kind: "unreachable",
          origin: requestedOrigin ?? "",
          message: "No active connection available.",
        };
      }
      const activeOrigin = before.connection.endpoint.origin;
      const normalized = requestedOrigin?.trim() || activeOrigin;
      if (normalized !== activeOrigin) {
        return {
          kind: "unreachable",
          origin: normalized,
          message:
            "Configured Server URL differs from the active local connection. Restart or reconnect to verify it.",
        };
      }
      const scope = deps.adminScope.acquire(
        before.connection,
        before.credential,
      );
      let profiles: unknown;
      try {
        profiles = await scope.request(profilesCall, options);
      } catch (error) {
        return classifyCompatibilityError(activeOrigin, error, options?.signal);
      }
      const after = deps.getState();
      if (options?.signal?.aborted) return { kind: "aborted" };
      if (
        after.accessVersion !== before.accessVersion ||
        after.connection !== before.connection ||
        after.credential !== before.credential ||
        after.view.signingOut ||
        !deps.adminScope.matches(
          before.connection,
          before.credential,
          scope as AdminScope,
        )
      ) {
        return { kind: "aborted" };
      }
      let committed = false;
      scope.commit(() => {
        committed = true;
      });
      if (!committed) return { kind: "aborted" };
      return evaluateProfilesCompatibility(activeOrigin, profiles);
    },
  };
}
