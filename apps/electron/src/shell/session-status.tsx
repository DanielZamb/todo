import type { RequestOptions } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopSession } from "../App.tsx";
import type { Profile } from "../session/session-tokens.ts";
import type { WhoamiResult } from "../session/session-whoami.ts";
import { Icon } from "./icons.tsx";
import {
  blockedSessionStatusReason,
  createSessionStatusController,
  formatCredentialKind,
  formatCredentialName,
  type SessionStatusInitialState,
} from "./session-status-state.ts";
import {
  formatTokenScope,
  formatTokenStatusLabel,
  formatTokenTimestamp,
  resolveTokenProfileName,
  tokenStatus,
} from "./token-state.ts";
import "./session-status.css";

export function SessionStatusSection({
  session,
  profiles,
  canWrite,
  reconnecting,
  signingOut = false,
  connectionError,
  copyText,
  initial,
  nowMs,
}: {
  readonly session: DesktopSession;
  readonly profiles: readonly Profile[];
  readonly canWrite: boolean;
  readonly reconnecting: boolean;
  readonly signingOut?: boolean;
  readonly connectionError?: string;
  readonly copyText?: (text: string) => Promise<void> | void;
  readonly initial?: SessionStatusInitialState;
  readonly nowMs?: number;
}) {
  const readWhoami =
    typeof (session as { readWhoami?: unknown }).readWhoami === "function"
      ? (
          session as {
            readonly readWhoami: (
              options?: RequestOptions,
            ) => Promise<WhoamiResult>;
          }
        ).readWhoami
      : undefined;

  const readWhoamiRef = useRef(readWhoami);
  readWhoamiRef.current = readWhoami;
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [copiedId, setCopiedId] = useState(false);

  const [controller] = useState(() =>
    createSessionStatusController({
      readWhoami: readWhoami
        ? (options) =>
            readWhoamiRef.current
              ? readWhoamiRef.current(options)
              : Promise.resolve({ kind: "aborted" } as const)
        : undefined,
      initial,
    }),
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const blocked = blockedSessionStatusReason({
    offline: Boolean(connectionError) || !canWrite,
    reconnecting,
    signingOut,
  });
  const offlineMessage =
    state.status === "offline" ? (state.error ?? blocked) : blocked;

  useEffect(() => {
    controller.setBlocked(blocked);
  }, [controller, blocked]);

  useEffect(() => () => controller.dispose(), [controller]);

  const info = state.credential;
  const credentialId = info?.id;
  useEffect(() => {
    if (credentialId === undefined) return;
    setCopiedId(false);
    if (copiedTimerRef.current !== undefined) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = undefined;
    }
  }, [credentialId]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== undefined) {
        clearTimeout(copiedTimerRef.current);
      }
    },
    [],
  );

  async function handleCopyId(id: string) {
    try {
      if (copyText) {
        await copyText(id);
      } else if (
        typeof navigator !== "undefined" &&
        navigator.clipboard?.writeText
      ) {
        await navigator.clipboard.writeText(id);
      } else {
        return;
      }
      setCopiedId(true);
      if (copiedTimerRef.current !== undefined) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = undefined;
        setCopiedId(false);
      }, 1800);
    } catch {
      // Ignore clipboard failures cleanly.
    }
  }

  const credStatus = info ? tokenStatus(info, nowMs) : undefined;
  const busy = state.refreshing || state.status === "loading";

  return (
    <section
      className="session-status"
      aria-labelledby="session-status-title"
      data-testid="session-status-section"
    >
      <div className="session-status-head">
        <div>
          <h2 id="session-status-title">Current Session</h2>
          <p className="session-status-meta">
            Active session and credential metadata reported by the server.
          </p>
        </div>
        <Button
          type="button"
          data-variant="outline"
          data-testid="session-status-refresh"
          disabled={blocked !== undefined || busy || !readWhoami}
          onClick={() => void controller.refresh()}
        >
          <Icon name="refresh" />
          {busy ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {offlineMessage && (
        <div
          className="session-status-banner"
          role="status"
          data-testid="session-status-offline"
        >
          <p>{offlineMessage}</p>
        </div>
      )}

      {!offlineMessage && state.status === "error" && state.error && (
        <div
          className="session-status-alert"
          role="alert"
          data-testid="session-status-error"
        >
          <p>{state.error}</p>
        </div>
      )}

      {!info && busy && (
        <p className="session-status-loading" role="status">
          Inspecting current credential…
        </p>
      )}

      {info && credStatus && (
        <dl
          className="session-status-grid"
          data-testid="session-status-details"
        >
          <div className="session-status-field">
            <dt>Credential</dt>
            <dd className="session-status-primary">
              <span>{formatCredentialName(info)}</span>
              <span
                className="session-status-badge"
                data-status={credStatus}
                data-testid="session-status-badge"
              >
                {formatTokenStatusLabel(credStatus)}
              </span>
            </dd>
          </div>
          <div className="session-status-field">
            <dt>Type</dt>
            <dd>{formatCredentialKind(info.kind)}</dd>
          </div>
          <div className="session-status-field">
            <dt>Scope</dt>
            <dd>{formatTokenScope(info.scope)}</dd>
          </div>
          <div className="session-status-field">
            <dt>Profile</dt>
            <dd>{resolveTokenProfileName(info.profile, profiles)}</dd>
          </div>
          <div className="session-status-field">
            <dt>ID</dt>
            <dd className="session-status-id-row">
              <code
                className="session-status-id session-status-mono"
                title={info.id}
                data-testid="session-status-id"
              >
                {info.id}
              </code>
              <Button
                type="button"
                className="session-status-copy"
                data-variant="outline"
                data-testid="session-status-copy-id"
                aria-label={copiedId ? "Copied session ID" : "Copy session ID"}
                title={copiedId ? "Copied" : "Copy session ID"}
                onClick={() => void handleCopyId(info.id)}
              >
                <Icon name={copiedId ? "check" : "copy"} />
              </Button>
            </dd>
          </div>
          <div className="session-status-field">
            <dt>Created</dt>
            <dd>{formatTokenTimestamp(info.created_at)}</dd>
          </div>
          <div className="session-status-field">
            <dt>Expires</dt>
            <dd>{formatTokenTimestamp(info.expires_at)}</dd>
          </div>
          <div className="session-status-field">
            <dt>Revoked</dt>
            <dd>
              {info.revoked_at !== null
                ? formatTokenTimestamp(info.revoked_at)
                : "Not revoked"}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
