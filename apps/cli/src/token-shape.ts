import { CredentialInfo, IssuedCredential, TokenOptions } from "@todo/contract";
import { Option, Schema } from "effect";
import { freezeShape } from "./freeze-shape.ts";
import {
  type Format,
  generatedAt,
  invalidArgs,
  iso,
  printJson,
} from "./output.ts";

// Access Token management wire shapes, argument validation, renderers, and reference guides
// (`packages/contract/src/http/auth-wire.ts`, `packages/domain/src/credentials/index.ts`, ADR-0005).

/** Frozen key lists for `IssuedCredential` and `CredentialInfo[]` envelopes, in order. */
// biome-ignore format: one key list per line
export const tokenKeys: readonly (readonly string[])[] = [
  ["generated_at", "operation_position", "id", "kind", "name", "profile", "scope", "created_at", "expires_at", "revoked_at", "credential"],
  ["generated_at", "tokens"],
  ["id", "kind", "name", "profile", "scope", "created_at", "expires_at", "revoked_at"],
  ["generation", "seq"],
];

export const TokenIssueBase = Schema.Struct({
  generated_at: Schema.String,
  ...IssuedCredential.fields,
});

export const tokenIssueResponse15 = <S extends Schema.Constraint>(
  source: S,
): S => freezeShape(source, tokenKeys);

export const TokenIssueResponse15 = tokenIssueResponse15(TokenIssueBase);

export const TokenListBase = Schema.Struct({
  generated_at: Schema.String,
  tokens: Schema.Array(CredentialInfo),
});

export const tokenListResponse15 = <S extends Schema.Constraint>(
  source: S,
): S => freezeShape(source, tokenKeys);

export const TokenListResponse15 = tokenListResponse15(TokenListBase);

export const TokenRevokeResponse15 = Schema.Struct({
  generated_at: Schema.String,
  status: Schema.Literal("revoked"),
  name: Schema.String,
});

const decodeTokenOptions = Schema.decodeUnknownSync(TokenOptions);
const decodeTokenName = Schema.decodeUnknownSync(TokenOptions.fields.name);

export function parseTokenIssueInput(input: {
  readonly name: string;
  readonly scope: string;
  readonly targetProfile: Option.Option<string>;
  readonly expiresAt: Option.Option<string>;
}): TokenOptions {
  if (Option.isSome(input.targetProfile) && input.targetProfile.value === "")
    throw invalidArgs("--target-profile must name a Profile");
  if (Option.isSome(input.expiresAt) && input.expiresAt.value === "")
    throw invalidArgs("--expires-at must be an ISO-8601 instant");
  try {
    return decodeTokenOptions({
      name: input.name,
      profile: Option.getOrNull(input.targetProfile),
      scope: input.scope,
      ...(Option.isSome(input.expiresAt)
        ? { expires_at: input.expiresAt.value }
        : {}),
    });
  } catch (error) {
    throw invalidArgs(`Invalid token options: ${String(error)}`);
  }
}

export function parseTokenName(name: string): string {
  try {
    return decodeTokenName(name);
  } catch {
    throw invalidArgs("Token name must be nonempty and at most 200 characters");
  }
}

export function renderTokenIssue(
  issued: typeof IssuedCredential.Type,
  format: Format,
  stamp = generatedAt(),
) {
  if (format === "json")
    return printJson(TokenIssueResponse15, { generated_at: stamp, ...issued });
  if (format === "table")
    return `NAME\tSCOPE\tPROFILE\tEXPIRES_AT\tTOKEN\n${issued.name ?? ""}\t${issued.scope}\t${issued.profile ?? "all"}\t${iso(issued.expires_at)}\t${issued.credential}\n`;
  return `# Access Token\n\n- name: ${issued.name ?? ""}\n- id: ${issued.id}\n- scope: ${issued.scope}\n- profile: ${issued.profile ?? "all"}\n- expires_at: ${iso(issued.expires_at)}\n- token: ${issued.credential}\n\nSave this token now; it is shown only once.\n`;
}

export function renderTokenList(
  tokens: readonly (typeof CredentialInfo.Type)[],
  format: Format,
  stamp = generatedAt(),
) {
  if (format === "json")
    return printJson(TokenListResponse15, { generated_at: stamp, tokens });
  if (format === "table")
    return `NAME\tKIND\tSCOPE\tPROFILE\tEXPIRES_AT\tREVOKED_AT\n${tokens
      .map(
        (token) =>
          `${token.name ?? ""}\t${token.kind}\t${token.scope}\t${token.profile ?? "all"}\t${iso(token.expires_at)}\t${token.revoked_at ? iso(token.revoked_at) : ""}\n`,
      )
      .join("")}`;
  if (tokens.length === 0) return "# Access Tokens\n\n_No Access Tokens._\n";
  return `# Access Tokens\n\n${tokens
    .map(
      (token) =>
        `- ${token.name ?? token.id} (${token.scope}, profile: ${token.profile ?? "all"}, expires: ${iso(token.expires_at)}, status: ${token.revoked_at ? `revoked (${iso(token.revoked_at)})` : "active"})`,
    )
    .join("\n")}\n`;
}

export function renderTokenRevoke(
  name: string,
  format: Format,
  stamp = generatedAt(),
) {
  if (format === "json")
    return printJson(TokenRevokeResponse15, {
      generated_at: stamp,
      status: "revoked",
      name,
    });
  return `revoked ${name}\n`;
}

export const tokenGuides = {
  token: {
    purpose: "Manage named Access Tokens with an active Owner Session.",
    synopsis: "todo token <issue|list|revoke>",
    flags: [],
    output: "Subcommands print Token metadata or one-time issued secrets.",
    examples: [
      "todo token issue ci-bot --scope read-only --format json",
      "todo token list --format json",
      "todo token revoke ci-bot",
    ],
  },
  "token issue": {
    purpose: "Issue a named Access Token under an active Owner Session.",
    synopsis:
      "todo token issue <name> [--scope read-only|read-write] [--target-profile <id>] [--expires-at <instant>]",
    flags: [
      "--scope read-only|read-write (default read-only)",
      "--target-profile <id> (limit Token access to one Profile)",
      "--expires-at <instant> (ISO-8601 UTC instant; default 90 days)",
    ],
    output:
      "JSON returns generated_at, Token metadata, credential (one-time secret), and operation_position when present. Markdown and table print the one-time token.",
    examples: [
      "todo token issue ci-reader --scope read-only --target-profile work --format json",
    ],
  },
  "token list": {
    purpose:
      "List issued Access Token metadata under an active Owner Session without revealing secrets.",
    synopsis: "todo token list",
    flags: [],
    output:
      "JSON returns generated_at and tokens (`CredentialInfo[]`, excluding secret credentials).",
    examples: ["todo token list --format json"],
  },
  "token revoke": {
    purpose: "Revoke a named Access Token under an active Owner Session.",
    synopsis: "todo token revoke <name>",
    flags: [],
    output:
      "JSON returns generated_at, status revoked, and name. Markdown and table print revoked <name>.",
    examples: ["todo token revoke ci-reader --format json"],
  },
} as const;
