import { Button } from "@ui-sdk/react/button";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type {
  AccessScope,
  CredentialInfo,
  IssuedCredential,
  Profile,
  ProfileId,
} from "../session/session-tokens.ts";
import { commitLayout, inputKind, type ShellProfiler } from "./interaction.ts";
import {
  TokenIssueDialog,
  TokenListView,
  TokenRevealCard,
  TokenRevokeDialog,
} from "./token-dialogs.tsx";
import {
  ALL_PROFILES_VALUE,
  buildTokenPayload,
  type ExpiryPreset,
  shouldClearRevealedSecret,
  TOKEN_OWNER_ONLY_MESSAGE,
  tokenErrorMessage,
} from "./token-state.ts";
import "./token-settings.css";

export type TokenSettingsInitialState = {
  readonly status?: "loading" | "ready" | "error";
  readonly tokens?: readonly CredentialInfo[];
  readonly forbidden?: boolean;
  readonly error?: string;
  readonly notice?: string;
  readonly revealed?: IssuedCredential;
  readonly copied?: boolean;
  readonly issueOpen?: boolean;
  readonly nameDraft?: string;
  readonly scopeDraft?: AccessScope;
  readonly profileDraft?: string;
  readonly presetDraft?: ExpiryPreset;
  readonly customIsoDraft?: string;
  readonly issueError?: string;
  readonly revokeTarget?: CredentialInfo;
  readonly revokeError?: string;
  readonly busy?: boolean;
  readonly offlineDetected?: boolean;
  readonly nowMs?: number;
};

export function resolveTokenWriteAccess({
  canWrite,
  offlineDetected,
}: {
  readonly canWrite: boolean;
  readonly offlineDetected: boolean;
}): {
  readonly offline: boolean;
  readonly effectiveCanWrite: boolean;
} {
  const offline = !canWrite || offlineDetected;
  return { offline, effectiveCanWrite: !offline };
}

export function runTokenLoadEffect(params: {
  readonly hasInitial: boolean;
  readonly canWrite: boolean;
  readonly loadTokens: (signal: AbortSignal) => void;
  readonly clearLoading: () => void;
}): () => void {
  const controller = new AbortController();
  if (!params.hasInitial) {
    if (params.canWrite) {
      params.loadTokens(controller.signal);
    } else {
      params.clearLoading();
    }
  }
  return () => {
    controller.abort();
  };
}

export function TokenSettings({
  session,
  bridge,
  profiler,
  profiles,
  profileId,
  canWrite,
  signingOut = false,
  initial,
}: {
  readonly session: DesktopSession;
  readonly bridge: Pick<DesktopBridge, "copyText">;
  readonly profiler?: ShellProfiler | undefined;
  readonly profiles: readonly Profile[];
  readonly profileId: ProfileId;
  readonly canWrite: boolean;
  readonly signingOut?: boolean;
  readonly initial?: TokenSettingsInitialState;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    () =>
      initial?.status ??
      (canWrite &&
      typeof (session as { listTokens?: unknown }).listTokens === "function"
        ? "loading"
        : "ready"),
  );
  const [tokens, setTokens] = useState<readonly CredentialInfo[]>(
    () => initial?.tokens ?? [],
  );
  const [forbidden, setForbidden] = useState(() => initial?.forbidden ?? false);
  const [error, setError] = useState<string | undefined>(() => initial?.error);
  const [notice, setNotice] = useState<string | undefined>(
    () => initial?.notice,
  );
  const [revealed, setRevealed] = useState<IssuedCredential | undefined>(
    () => initial?.revealed,
  );
  const [copied, setCopied] = useState(() => initial?.copied ?? false);
  const [copyError, setCopyError] = useState<string>();

  const [issueOpen, setIssueOpen] = useState(() => initial?.issueOpen ?? false);
  const [nameDraft, setNameDraft] = useState(() => initial?.nameDraft ?? "");
  const [scopeDraft, setScopeDraft] = useState<AccessScope>(
    () => initial?.scopeDraft ?? "read-only",
  );
  const [profileDraft, setProfileDraft] = useState(
    () => initial?.profileDraft ?? ALL_PROFILES_VALUE,
  );
  const [presetDraft, setPresetDraft] = useState<ExpiryPreset>(
    () => initial?.presetDraft ?? "default",
  );
  const [customIsoDraft, setCustomIsoDraft] = useState(
    () => initial?.customIsoDraft ?? "",
  );
  const [issueError, setIssueError] = useState<string | undefined>(
    () => initial?.issueError,
  );
  const [revokeTarget, setRevokeTarget] = useState<CredentialInfo | undefined>(
    () => initial?.revokeTarget,
  );
  const [revokeError, setRevokeError] = useState<string | undefined>(
    () => initial?.revokeError,
  );
  const [offlineDetected, setOfflineDetected] = useState(
    () => initial?.offlineDetected ?? false,
  );
  const [busy, setBusy] = useState(() => initial?.busy ?? false);

  const mountedRef = useRef(true);
  const prevProfileRef = useRef<ProfileId>(profileId);
  const { offline, effectiveCanWrite } = resolveTokenWriteAccess({
    canWrite,
    offlineDetected,
  });

  const loadTokens = useCallback(
    async (signal?: AbortSignal) => {
      if (
        typeof (session as { listTokens?: unknown }).listTokens !== "function"
      ) {
        return;
      }
      setStatus("loading");
      setError(undefined);
      const res = await session.listTokens(signal ? { signal } : undefined);
      if (signal?.aborted || !mountedRef.current || res.kind === "aborted") {
        return;
      }
      if (res.kind === "ok") {
        setOfflineDetected(false);
        setForbidden(false);
        setTokens(res.value);
        setStatus("ready");
        return;
      }
      if (res.kind === "offline") {
        setOfflineDetected(true);
        setError(undefined);
        setStatus("ready");
        return;
      }
      if (res.kind === "forbidden") {
        setForbidden(true);
        setError(TOKEN_OWNER_ONLY_MESSAGE);
        setStatus("error");
        return;
      }
      setError(tokenErrorMessage(res, "list"));
      setStatus("error");
    },
    [session],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setRevealed(undefined);
    };
  }, []);

  useEffect(() => {
    if (!initial && canWrite) {
      setOfflineDetected(false);
    }
    return runTokenLoadEffect({
      hasInitial: initial !== undefined,
      canWrite,
      loadTokens: (signal) => {
        void loadTokens(signal);
      },
      clearLoading: () =>
        setStatus((prev) => (prev === "loading" ? "ready" : prev)),
    });
  }, [initial, canWrite, loadTokens]);

  useEffect(() => {
    if (
      shouldClearRevealedSecret({
        previousProfileId: prevProfileRef.current,
        profileId,
        signingOut,
        revealedName: revealed?.name ?? null,
      })
    ) {
      setRevealed(undefined);
      setCopied(false);
      setCopyError(undefined);
    }
    prevProfileRef.current = profileId;
  }, [profileId, signingOut, revealed]);

  function openIssueDialog() {
    setNameDraft("");
    setScopeDraft("read-only");
    setProfileDraft(ALL_PROFILES_VALUE);
    setPresetDraft("default");
    setCustomIsoDraft("");
    setIssueError(undefined);
    setIssueOpen(true);
  }

  async function handleIssueSubmit() {
    if (!effectiveCanWrite || busy) return;
    const existingNames = tokens
      .map((token) => token.name)
      .filter((n): n is string => n !== null);
    const built = buildTokenPayload({
      name: nameDraft,
      scope: scopeDraft,
      profileValue: profileDraft,
      preset: presetDraft,
      customIso: customIsoDraft,
      existingNames,
    });
    if (!built.ok) {
      setIssueError(built.error);
      return;
    }
    setBusy(true);
    setIssueError(undefined);
    setNotice(undefined);
    const res = await session.issueToken(built.payload);
    if (!mountedRef.current || res.kind === "aborted") return;
    setBusy(false);
    if (res.kind !== "ok") {
      if (res.kind === "forbidden") setForbidden(true);
      if (res.kind === "offline") setOfflineDetected(true);
      setIssueError(tokenErrorMessage(res, "issue"));
      return;
    }
    setOfflineDetected(false);
    setIssueOpen(false);
    setRevealed(res.value);
    setCopied(false);
    setCopyError(undefined);
    setNotice(`Issued token "${res.value.name ?? res.value.id}".`);
    await loadTokens();
  }

  async function handleRevokeConfirm() {
    if (!effectiveCanWrite || busy || !revokeTarget) return;
    const tokenName = revokeTarget.name;
    if (!tokenName) {
      setRevokeError("Only named Access Tokens can be revoked.");
      return;
    }
    setBusy(true);
    setRevokeError(undefined);
    const res = await session.revokeToken(tokenName);
    if (!mountedRef.current || res.kind === "aborted") return;
    setBusy(false);
    if (res.kind !== "ok") {
      if (res.kind === "forbidden") setForbidden(true);
      if (res.kind === "offline") setOfflineDetected(true);
      setRevokeError(tokenErrorMessage(res, "revoke"));
      return;
    }
    setOfflineDetected(false);
    if (
      shouldClearRevealedSecret({
        previousProfileId: profileId,
        profileId,
        signingOut,
        revokedName: tokenName,
        revealedName: revealed?.name ?? null,
      })
    ) {
      setRevealed(undefined);
      setCopied(false);
      setCopyError(undefined);
    }
    setRevokeTarget(undefined);
    setNotice(`Revoked token "${tokenName}".`);
    await loadTokens();
  }

  async function handleCopySecret() {
    if (!revealed) return;
    setCopyError(undefined);
    try {
      await bridge.copyText(revealed.credential);
      if (mountedRef.current) setCopied(true);
    } catch {
      if (mountedRef.current) {
        setCopyError("Could not copy the secret to the clipboard.");
      }
    }
  }

  return (
    <section
      className="token-settings"
      aria-labelledby="token-settings-title"
      data-testid="token-settings"
    >
      <header className="token-settings-head">
        <div>
          <h2 id="token-settings-title">Access Tokens</h2>
          <p className="token-settings-meta">
            Manage bearer credentials scoped by Profile and permission level.
          </p>
        </div>
        <div className="token-settings-actions">
          <Button
            type="button"
            data-testid="token-refresh"
            disabled={!effectiveCanWrite || busy || forbidden}
            onClick={() => void loadTokens()}
          >
            Refresh
          </Button>
          <Button
            type="button"
            data-variant="outline"
            data-testid="token-issue-open"
            disabled={!effectiveCanWrite || busy || forbidden}
            onClick={openIssueDialog}
          >
            Issue token…
          </Button>
        </div>
      </header>

      {offline && (
        <div
          className="token-settings-banner"
          role="status"
          data-testid="token-offline-banner"
        >
          <p>
            Offline (read only): reconnect as an Owner to manage Access Tokens.
          </p>
        </div>
      )}

      {forbidden && (
        <div
          className="token-settings-alert"
          role="alert"
          data-testid="token-owner-only"
        >
          <p>{TOKEN_OWNER_ONLY_MESSAGE}</p>
        </div>
      )}

      {!forbidden && !offline && error && (
        <div className="token-settings-alert" role="alert">
          <p>{error}</p>
        </div>
      )}

      {notice && (
        <div className="token-settings-banner" role="status">
          <p>{notice}</p>
        </div>
      )}

      {revealed && !signingOut && (
        <TokenRevealCard
          key={revealed.id}
          issued={revealed}
          profiles={profiles}
          copied={copied}
          copyError={copyError}
          onCopy={() => void handleCopySecret()}
          onToggleReveal={(_next, event) => {
            commitLayout(
              profiler?.startInteraction(
                { inventory_id: "I08", subtype: "toggleMetadata" },
                { input_kind: inputKind(event) },
              ),
              "completed",
            );
          }}
          onDismiss={() => {
            setRevealed(undefined);
            setCopied(false);
            setCopyError(undefined);
          }}
        />
      )}

      {!forbidden &&
        (status === "loading" && tokens.length === 0 ? (
          <p className="token-settings-meta" role="status">
            Loading Access Tokens…
          </p>
        ) : (
          <TokenListView
            tokens={tokens}
            profiles={profiles}
            canWrite={effectiveCanWrite}
            busy={busy}
            nowMs={initial?.nowMs}
            onSelectRevoke={(token) => {
              setRevokeError(undefined);
              setRevokeTarget(token);
            }}
          />
        ))}

      <TokenIssueDialog
        open={issueOpen}
        profiles={profiles}
        name={nameDraft}
        scope={scopeDraft}
        profileValue={profileDraft}
        preset={presetDraft}
        customIso={customIsoDraft}
        busy={busy}
        canWrite={effectiveCanWrite}
        error={issueError}
        onNameChange={setNameDraft}
        onScopeChange={setScopeDraft}
        onProfileChange={setProfileDraft}
        onPresetChange={setPresetDraft}
        onCustomIsoChange={setCustomIsoDraft}
        onSubmit={() => void handleIssueSubmit()}
        onCancel={() => {
          if (!busy) setIssueOpen(false);
        }}
      />

      <TokenRevokeDialog
        target={revokeTarget}
        busy={busy}
        canWrite={effectiveCanWrite}
        error={revokeError}
        onConfirm={() => void handleRevokeConfirm()}
        onCancel={() => {
          if (!busy) setRevokeTarget(undefined);
        }}
      />
    </section>
  );
}
