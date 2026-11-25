import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { useState } from "react";
import type {
  AccessScope,
  CredentialInfo,
  IssuedCredential,
  Profile,
} from "../session/session-tokens.ts";
import {
  ALL_PROFILES_VALUE,
  canRevokeToken,
  type ExpiryPreset,
  formatTokenScope,
  formatTokenStatusLabel,
  formatTokenTimestamp,
  MAX_TOKEN_NAME,
  maskTokenCredential,
  resolveTokenProfileName,
  sortTokens,
  tokenStatus,
} from "./token-state.ts";

function formatTokenProfileLabel(
  profileId: CredentialInfo["profile"],
  profiles: readonly Profile[],
): string {
  if (profileId === null) return "All Profiles";
  return resolveTokenProfileName(profileId, profiles);
}

const SCOPE_OPTIONS: readonly {
  readonly value: AccessScope;
  readonly label: string;
}[] = [
  { value: "read-only", label: "Read only" },
  { value: "read-write", label: "Read & write" },
];

const EXPIRY_OPTIONS: readonly {
  readonly value: ExpiryPreset;
  readonly label: string;
}[] = [
  { value: "default", label: "Default (90 days)" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "custom", label: "Custom UTC timestamp" },
];

export function TokenRevealCard({
  issued,
  profiles,
  copied,
  copyError,
  onCopy,
  onToggleReveal,
  onDismiss,
}: {
  readonly issued: IssuedCredential;
  readonly profiles: readonly Profile[];
  readonly copied: boolean;
  readonly copyError?: string | undefined;
  readonly onCopy: () => void;
  readonly onToggleReveal?: (next: boolean, event: Event | undefined) => void;
  readonly onDismiss: () => void;
}) {
  const [trackedId, setTrackedId] = useState(issued.id);
  const [revealed, setRevealed] = useState(false);

  if (trackedId !== issued.id) {
    setTrackedId(issued.id);
    setRevealed(false);
  }

  return (
    <section
      className="token-reveal-card"
      aria-label="New Access Token secret"
      data-testid="token-reveal-card"
    >
      <div className="token-settings-head">
        <div>
          <h3 className="token-reveal-title">
            Access Token “{issued.name ?? issued.id}” issued
          </h3>
          <p className="token-settings-meta">
            {formatTokenScope(issued.scope)} ·{" "}
            {formatTokenProfileLabel(issued.profile, profiles)} · Expires{" "}
            {formatTokenTimestamp(issued.expires_at)}
          </p>
        </div>
        <Button
          type="button"
          data-variant="solid"
          data-testid="token-reveal-dismiss"
          onClick={onDismiss}
        >
          Done
        </Button>
      </div>

      <p className="token-reveal-notice">
        Copy this token secret now. It will not be shown again after you dismiss
        this panel.
      </p>

      <div className="token-reveal-controls">
        <Label className="token-reveal-toggle">
          <Switch
            checked={revealed}
            aria-label="Reveal token"
            data-testid="token-reveal-switch"
            onCheckedChange={(next, details) => {
              setRevealed(next);
              onToggleReveal?.(next, details.event);
            }}
          >
            <SwitchThumb />
          </Switch>
          <span>Reveal token</span>
        </Label>
      </div>

      <div className="token-secret-box">
        <code
          className="token-mono"
          data-testid="token-reveal-value"
          data-masked={revealed ? "false" : "true"}
          data-agent-hidden=""
        >
          {revealed
            ? issued.credential
            : maskTokenCredential(issued.credential)}
        </code>
        <Button type="button" data-testid="token-copy-secret" onClick={onCopy}>
          {copied ? "Copied secret" : "Copy secret"}
        </Button>
      </div>

      {copyError && (
        <div className="token-settings-alert" role="alert">
          <p>{copyError}</p>
        </div>
      )}
    </section>
  );
}

export function TokenListView({
  tokens,
  profiles,
  canWrite,
  busy,
  nowMs,
  onSelectRevoke,
}: {
  readonly tokens: readonly CredentialInfo[];
  readonly profiles: readonly Profile[];
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly nowMs?: number | undefined;
  readonly onSelectRevoke: (token: CredentialInfo) => void;
}) {
  const ordered = sortTokens(tokens, nowMs);
  if (ordered.length === 0) {
    return (
      <p className="token-settings-meta" data-testid="token-empty">
        No Access Tokens have been issued yet.
      </p>
    );
  }
  return (
    <ol className="token-list" data-testid="token-list">
      {ordered.map((token) => {
        const status = tokenStatus(token, nowMs);
        return (
          <li
            key={token.id}
            className="token-row"
            data-testid="token-row"
            data-status={status}
          >
            <div className="token-row-main">
              <div className="token-row-title">
                <span>{token.name ?? token.id}</span>
                <span className="token-badge" data-status={status}>
                  {formatTokenStatusLabel(status)}
                </span>
                <span className="token-badge">
                  {formatTokenScope(token.scope)}
                </span>
              </div>
              <p className="token-settings-meta">
                Profile: {formatTokenProfileLabel(token.profile, profiles)} ·
                Created {formatTokenTimestamp(token.created_at)} · Expires{" "}
                {formatTokenTimestamp(token.expires_at)}
                {token.revoked_at !== null
                  ? ` · Revoked ${formatTokenTimestamp(token.revoked_at)}`
                  : ""}
              </p>
            </div>
            <div className="token-settings-actions">
              <Button
                type="button"
                data-destructive=""
                data-testid="token-revoke-trigger"
                disabled={!canRevokeToken(token, canWrite, busy)}
                onClick={() => onSelectRevoke(token)}
              >
                {status === "revoked" ? "Revoked" : "Revoke"}
              </Button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function TokenIssueDialog({
  open,
  profiles,
  name,
  scope,
  profileValue,
  preset,
  customIso,
  busy,
  canWrite,
  error,
  onNameChange,
  onScopeChange,
  onProfileChange,
  onPresetChange,
  onCustomIsoChange,
  onSubmit,
  onCancel,
}: {
  readonly open: boolean;
  readonly profiles: readonly Profile[];
  readonly name: string;
  readonly scope: AccessScope;
  readonly profileValue: string;
  readonly preset: ExpiryPreset;
  readonly customIso: string;
  readonly busy: boolean;
  readonly canWrite: boolean;
  readonly error?: string | undefined;
  readonly onNameChange: (value: string) => void;
  readonly onScopeChange: (value: AccessScope) => void;
  readonly onProfileChange: (value: string) => void;
  readonly onPresetChange: (value: ExpiryPreset) => void;
  readonly onCustomIsoChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  const profileItems = [
    { value: ALL_PROFILES_VALUE, label: "All Profiles" },
    ...profiles.map((profile) => ({
      value: profile.id,
      label: resolveTokenProfileName(profile.id, profiles),
    })),
  ];

  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogBackdrop className="token-dialog-backdrop" />
      <DialogContent className="token-dialog" data-testid="token-issue-dialog">
        <DialogTitle>Issue Access Token</DialogTitle>
        <DialogDescription>
          Create a scoped credential for scripts or automation tools. You can
          copy the secret once after creation.
        </DialogDescription>

        <form
          className="token-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div className="token-form-body">
            <Field className="token-field">
              <FieldLabel>Name</FieldLabel>
              <Input
                data-testid="token-name-input"
                maxLength={MAX_TOKEN_NAME}
                placeholder="e.g. CI Automation"
                value={name}
                disabled={busy}
                onChange={(event) => onNameChange(event.target.value)}
              />
            </Field>

            <Field className="token-field">
              <FieldLabel>Scope</FieldLabel>
              <Select
                items={SCOPE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
                value={scope}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === "read-only" || value === "read-write") {
                    onScopeChange(value);
                  }
                }}
              >
                <SelectTrigger
                  className="token-select-trigger"
                  data-testid="token-scope-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="token-select-content">
                  {SCOPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                      <SelectItemIndicator />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field className="token-field">
              <FieldLabel>Profile</FieldLabel>
              <Select
                items={profileItems}
                value={profileValue}
                disabled={busy}
                onValueChange={(value) => {
                  if (value !== null) onProfileChange(value);
                }}
              >
                <SelectTrigger
                  className="token-select-trigger"
                  data-testid="token-profile-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="token-select-content">
                  {profileItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                      <SelectItemIndicator />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field className="token-field">
              <FieldLabel>Expiration</FieldLabel>
              <Select
                items={EXPIRY_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
                value={preset}
                disabled={busy}
                onValueChange={(value) => {
                  if (
                    value === "default" ||
                    value === "7d" ||
                    value === "30d" ||
                    value === "90d" ||
                    value === "custom"
                  ) {
                    onPresetChange(value);
                  }
                }}
              >
                <SelectTrigger
                  className="token-select-trigger"
                  data-testid="token-expiry-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="token-select-content">
                  {EXPIRY_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                      <SelectItemIndicator />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {preset === "custom" && (
              <Field className="token-field">
                <FieldLabel>Expires at (UTC ISO-8601)</FieldLabel>
                <Input
                  data-testid="token-expiry-custom-input"
                  placeholder="2027-01-15T00:00:00Z"
                  value={customIso}
                  disabled={busy}
                  onChange={(event) => onCustomIsoChange(event.target.value)}
                />
              </Field>
            )}

            {error && (
              <div className="token-settings-alert" role="alert">
                <p>{error}</p>
              </div>
            )}
          </div>

          <footer className="token-dialog-footer">
            <Button type="button" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="submit"
              data-variant="solid"
              data-testid="token-issue-submit"
              disabled={!canWrite || busy}
            >
              {busy ? "Issuing…" : "Issue token"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TokenRevokeDialog({
  target,
  busy,
  canWrite,
  error,
  onConfirm,
  onCancel,
}: {
  readonly target: CredentialInfo | undefined;
  readonly busy: boolean;
  readonly canWrite: boolean;
  readonly error?: string | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <AlertDialog
      open={target !== undefined}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialogBackdrop className="token-dialog-backdrop" />
      <AlertDialogContent
        className="token-dialog"
        data-testid="token-revoke-dialog"
      >
        <AlertDialogTitle>Revoke Access Token?</AlertDialogTitle>
        <div className="token-form-body">
          <AlertDialogDescription>
            Revoking “{target?.name ?? target?.id ?? "token"}” immediately
            blocks any client or script using it. This cannot be undone.
          </AlertDialogDescription>

          {error && (
            <div className="token-settings-alert" role="alert">
              <p>{error}</p>
            </div>
          )}
        </div>

        <footer className="token-dialog-footer">
          <AlertDialogClose disabled={busy}>Cancel</AlertDialogClose>
          <Button
            type="button"
            data-destructive=""
            data-testid="token-revoke-confirm"
            disabled={!canWrite || busy || target === undefined}
            onClick={onConfirm}
          >
            {busy ? "Revoking…" : "Revoke token"}
          </Button>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}
