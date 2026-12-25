import { Option } from "effect";

export type AuthSelection = {
  readonly profile: string;
  readonly credentialProfile?: string;
  /** The remote host the command named, which a recovery command has to name again. */
  readonly remote?: string;
  /** Only the Owner may run the command, so an Access Token is no way back. */
  readonly ownerOnly?: true;
};

export const EXPIRE_SOON_WINDOW_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** Extracts the target Profile and optional credential Profile from parsed CLI config. */
export function selectionFromConfig(cfg: {
  readonly profile: string;
  readonly credentialProfile: Option.Option<string>;
  readonly remote?: Option.Option<string> | undefined;
}): AuthSelection {
  const credentialProfile = Option.getOrUndefined(cfg.credentialProfile);
  const remote = cfg.remote && Option.getOrUndefined(cfg.remote);
  return {
    profile: cfg.profile,
    ...(credentialProfile === undefined ? {} : { credentialProfile }),
    ...(remote === undefined ? {} : { remote }),
  };
}

/** Formats an argv value for copy-pasteable shell recovery commands. */
export function formatShellArg(value: string): string {
  if (/^[A-Za-z0-9._:/@][A-Za-z0-9._:/@-]*$/u.test(value)) return value;
  return `'${value.replace(/'/gu, "'\\''")}'`;
}

/** Builds the exact `todo login` command for the active Profile selection. */
export function formatLoginRecoveryCommand(selection: AuthSelection): string {
  const parts = ["todo login --profile", formatShellArg(selection.profile)];
  if (selection.credentialProfile !== undefined) {
    parts.push(
      "--credential-profile",
      formatShellArg(selection.credentialProfile),
    );
  }
  if (selection.remote !== undefined)
    parts.push("--remote", formatShellArg(selection.remote));
  return parts.join(" ");
}

/** The remote host of a selection, or undefined for the server on this computer. */
export const selectedRemote = ({ remote }: AuthSelection) =>
  remote?.toLowerCase() === "local" ? undefined : remote;

/** The sign-in that an Owner-only command asks for. On this computer the plain command is enough. */
export const ownerLogin = (selection?: AuthSelection) =>
  selection && selectedRemote(selection) !== undefined
    ? formatLoginRecoveryCommand(selection)
    : "todo login";

const storeToken = (remote: string) =>
  `todo remote token ${formatShellArg(remote)}`;

/**
 * Formats expired/invalid Session refusal text while keeping the `"invalid or expired session"`
 * prefix required by server-refusal matching (`harness/src/oracle-refusal.ts`).
 */
export function expiredSessionMessage(selection: AuthSelection): string {
  const remote = selectedRemote(selection);
  return `invalid or expired session; run ${formatLoginRecoveryCommand(selection)}${remote === undefined || selection.ownerOnly || selection.credentialProfile !== undefined ? "" : `, or store a new Access Token of the host with ${storeToken(remote)}`}`;
}

/** Why a remote host knows the credential and still refuses the command. */
export function forbiddenMessage(
  remote: string,
  selection: AuthSelection,
  reason: string | undefined,
): string {
  const login = formatLoginRecoveryCommand(selection);
  switch (reason) {
    case "write_scope":
      return `The Access Token stored for ${remote} only reads. Issue one on the host with todo token issue <name> --scope read-write and store it with ${storeToken(remote)}, or run ${login}.`;
    case "owner_required":
      return `Only the Owner of ${remote} may do this, and an Access Token is stored for it. Run ${login}.`;
    default:
      return `${remote} does not let the stored credential do this. Run ${login}, or store another Access Token with ${storeToken(remote)}.`;
  }
}

/** Formats missing local credential refusal text with the exact `todo login` flags. */
export function missingCredentialMessage(selection: AuthSelection): string {
  const command = formatLoginRecoveryCommand(selection);
  const remote = selectedRemote(selection);
  if (remote !== undefined && selection.credentialProfile === undefined)
    return `run ${command}, or store an Access Token of the host with ${storeToken(remote)}`;
  return selection.credentialProfile === undefined
    ? `run ${command}`
    : `No stored credential for credential Profile ${JSON.stringify(selection.credentialProfile)}. Run ${command}.`;
}

/** Reads `--profile`, `--credential-profile` and `--remote` from raw argv ahead of any `--` sentinel. */
export function parseCredentialSelectionFromArgv(
  argv: readonly string[],
): AuthSelection {
  let profile: string | undefined;
  let credentialProfile: string | undefined;
  let remote: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === undefined || arg === "--") break;
    if (!arg.startsWith("--")) continue;
    const equals = arg.indexOf("=");
    const name = equals < 0 ? arg : arg.slice(0, equals);
    if (
      name !== "--profile" &&
      name !== "--credential-profile" &&
      name !== "--remote"
    )
      continue;
    let value: string | undefined;
    if (equals >= 0) {
      value = arg.slice(equals + 1);
    } else {
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("--")) {
        value = next;
        index += 1;
      }
    }
    if (value !== undefined && value.length > 0) {
      if (name === "--profile") profile = value;
      else if (name === "--remote") remote = value;
      else credentialProfile = value;
    }
  }
  return {
    profile: profile ?? "default",
    ...(credentialProfile === undefined ? {} : { credentialProfile }),
    ...(remote === undefined ? {} : { remote }),
  };
}

/** Formats positive or expired remaining Session lifetime compactly for human output. */
export function formatRemainingExpiry(remainingMs: number): string {
  if (remainingMs <= 0) return "expires now";
  if (remainingMs < MINUTE_MS) return "in <1m";
  if (remainingMs < HOUR_MS)
    return `in ${Math.floor(remainingMs / MINUTE_MS)}m`;
  if (remainingMs < EXPIRE_SOON_WINDOW_MS) {
    const hours = Math.floor(remainingMs / HOUR_MS);
    const minutes = Math.floor((remainingMs % HOUR_MS) / MINUTE_MS);
    return minutes > 0 ? `in ${hours}h ${minutes}m` : `in ${hours}h`;
  }
  const days = Math.floor(remainingMs / EXPIRE_SOON_WINDOW_MS);
  const hours = Math.floor((remainingMs % EXPIRE_SOON_WINDOW_MS) / HOUR_MS);
  return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
}

/** Formats `todo whoami` Markdown/table output with remaining lifetime and <24h renewal command. */
export function formatWhoamiLine({
  profileId,
  expiresAt,
  nowMs,
  selection,
}: {
  readonly profileId: string;
  readonly expiresAt: string;
  readonly nowMs: number;
  readonly selection: AuthSelection;
}): string {
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return `owner (${profileId}) expires ${expiresAt}\n`;
  }
  const remainingMs = expiresMs - nowMs;
  const remaining = formatRemainingExpiry(remainingMs);
  if (remainingMs < EXPIRE_SOON_WINDOW_MS) {
    return `owner (${profileId}) expires ${expiresAt} (${remaining}; renew with ${formatLoginRecoveryCommand(selection)})\n`;
  }
  return `owner (${profileId}) expires ${expiresAt} (${remaining})\n`;
}
