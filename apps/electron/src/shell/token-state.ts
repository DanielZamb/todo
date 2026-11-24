import type {
  AccessScope,
  CredentialInfo,
  Profile,
  ProfileId,
  TokenOpResult,
  TokenOptions,
} from "../session/session-tokens.ts";

export const MAX_TOKEN_NAME = 200;
export const MAX_INSTANT_LENGTH = 40;
export const ALL_PROFILES_VALUE = "__all__";
export const MASKED_TOKEN_PLACEHOLDER = "••••••••••••••••••••••••••••••••";
export const TOKEN_OWNER_ONLY_MESSAGE =
  "Access Token management requires an Owner session.";

export function maskTokenCredential(_credential: string): string {
  return MASKED_TOKEN_PLACEHOLDER;
}

export type TokenStatus = "active" | "expired" | "revoked";
export type ExpiryPreset = "default" | "7d" | "30d" | "90d" | "custom";

const instantPattern =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/u;

export function tokenStatus(
  info: Pick<CredentialInfo, "expires_at" | "revoked_at">,
  nowMs: number = Date.now(),
): TokenStatus {
  if (info.revoked_at !== null) return "revoked";
  const expiresMs = Date.parse(info.expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return "expired";
  return "active";
}

const statusRank: Record<TokenStatus, number> = {
  active: 0,
  expired: 1,
  revoked: 2,
};

export function sortTokens(
  tokens: readonly CredentialInfo[],
  nowMs: number = Date.now(),
): readonly CredentialInfo[] {
  return [...tokens].sort((a, b) => {
    const rankDiff =
      statusRank[tokenStatus(a, nowMs)] - statusRank[tokenStatus(b, nowMs)];
    if (rankDiff !== 0) return rankDiff;
    return (a.name ?? a.id).localeCompare(b.name ?? b.id);
  });
}

export function formatTokenScope(scope: AccessScope): string {
  return scope === "read-write" ? "Read & write" : "Read only";
}

export function formatTokenStatusLabel(status: TokenStatus): string {
  if (status === "active") return "Active";
  if (status === "expired") return "Expired";
  return "Revoked";
}

export function resolveTokenProfileName(
  profileId: ProfileId | null,
  profiles: readonly Profile[],
): string {
  if (profileId === null) return "All profiles";
  const match = profiles.find((profile) => profile.id === profileId);
  if (!match) return profileId;
  const duplicates = profiles.filter(
    (profile) => profile.name === match.name,
  ).length;
  return duplicates > 1 ? `${match.name} (${match.id})` : match.name;
}

export function formatTokenTimestamp(iso: string): string {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(millis));
}

export function validateTokenName(
  raw: string,
  existingNames?: readonly string[],
):
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: "Enter a token name." };
  }
  if (trimmed.length > MAX_TOKEN_NAME) {
    return {
      ok: false,
      error: `Token names must be at most ${MAX_TOKEN_NAME} characters.`,
    };
  }
  if (existingNames?.includes(trimmed)) {
    return { ok: false, error: `A token named "${trimmed}" already exists.` };
  }
  return { ok: true, value: trimmed };
}

export function validateCustomExpiry(
  raw: string,
  nowMs: number = Date.now(),
):
  | { readonly ok: true; readonly value: TokenOptions["expires_at"] }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      error:
        "Enter a UTC expiration timestamp (for example, 2027-01-15T00:00:00Z).",
    };
  }
  if (trimmed.length > MAX_INSTANT_LENGTH) {
    return {
      ok: false,
      error: `Expiration timestamp must be at most ${MAX_INSTANT_LENGTH} characters.`,
    };
  }
  if (!instantPattern.test(trimmed)) {
    return {
      ok: false,
      error: "Use UTC ISO-8601 format (YYYY-MM-DDTHH:MM:SSZ).",
    };
  }
  const datePart = trimmed.slice(0, 10);
  const dayMillis = Date.parse(datePart);
  if (
    !Number.isFinite(dayMillis) ||
    new Date(dayMillis).toISOString().slice(0, 10) !== datePart
  ) {
    return {
      ok: false,
      error: "Enter a valid calendar date in UTC ISO-8601 format.",
    };
  }
  const millis = Date.parse(trimmed);
  if (!Number.isFinite(millis) || millis <= nowMs) {
    return {
      ok: false,
      error: "Expiration must be later than the current time.",
    };
  }
  return {
    ok: true,
    value: trimmed as NonNullable<TokenOptions["expires_at"]>,
  };
}

const presetDays: Record<
  Exclude<ExpiryPreset, "default" | "custom">,
  number
> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

export function resolveExpiryInput({
  preset,
  customIso,
  nowMs = Date.now(),
}: {
  readonly preset: ExpiryPreset;
  readonly customIso: string;
  readonly nowMs?: number;
}):
  | { readonly ok: true; readonly value: TokenOptions["expires_at"] }
  | { readonly ok: false; readonly error: string } {
  if (preset === "default") return { ok: true, value: undefined };
  if (preset === "custom") return validateCustomExpiry(customIso, nowMs);
  const iso = new Date(
    nowMs + presetDays[preset] * 86_400_000,
  ).toISOString() as NonNullable<TokenOptions["expires_at"]>;
  return { ok: true, value: iso };
}

export function buildTokenPayload({
  name,
  scope,
  profileValue,
  preset,
  customIso,
  existingNames,
  nowMs = Date.now(),
}: {
  readonly name: string;
  readonly scope: AccessScope;
  readonly profileValue: string;
  readonly preset: ExpiryPreset;
  readonly customIso: string;
  readonly existingNames?: readonly string[];
  readonly nowMs?: number;
}):
  | { readonly ok: true; readonly payload: TokenOptions }
  | { readonly ok: false; readonly error: string } {
  const nameResult = validateTokenName(name, existingNames);
  if (!nameResult.ok) return nameResult;
  const expiryResult = resolveExpiryInput({ preset, customIso, nowMs });
  if (!expiryResult.ok) return expiryResult;
  const profile =
    profileValue === ALL_PROFILES_VALUE ? null : (profileValue as ProfileId);
  return {
    ok: true,
    payload: {
      name: nameResult.value,
      profile,
      scope,
      ...(expiryResult.value === undefined
        ? {}
        : { expires_at: expiryResult.value }),
    },
  };
}

export function canRevokeToken(
  token: Pick<CredentialInfo, "name" | "revoked_at">,
  canWrite: boolean,
  busy: boolean,
): boolean {
  return canWrite && !busy && token.revoked_at === null && token.name !== null;
}

export function tokenErrorMessage(
  result: Exclude<TokenOpResult<unknown>, { readonly kind: "ok" | "aborted" }>,
  context: "list" | "issue" | "revoke",
): string {
  switch (result.kind) {
    case "forbidden":
      return TOKEN_OWNER_ONLY_MESSAGE;
    case "offline":
      return result.message;
    case "not_found":
      return context === "revoke"
        ? "That Access Token no longer exists."
        : result.message;
    case "stale_scope":
      return "The active session changed before the Access Token request finished.";
    case "failed":
      return result.message;
    case "refused":
      if (result.status === 401 && result.message === "invalid_request") {
        if (context === "issue") {
          return "Could not issue token: check that the name is unique, the Profile exists, and expiration is in the future.";
        }
        if (context === "revoke") {
          return "That Access Token was not found or could not be revoked.";
        }
      }
      return result.message;
  }
}

export function shouldClearRevealedSecret(params: {
  readonly previousProfileId: ProfileId;
  readonly profileId: ProfileId;
  readonly signingOut: boolean;
  readonly revokedName?: string;
  readonly revealedName: string | null;
}): boolean {
  if (params.signingOut) return true;
  if (params.previousProfileId !== params.profileId) return true;
  if (
    params.revokedName !== undefined &&
    params.revealedName === params.revokedName
  ) {
    return true;
  }
  return false;
}
