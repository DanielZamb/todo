import { ClientFailure, HttpRefusal } from "@todo/client-core";
import { exitStatus, Forbidden } from "@todo/contract";
import { Option, Schema } from "effect";
import {
  type AuthSelection,
  expiredSessionMessage,
  forbiddenMessage,
  selectedRemote,
} from "./auth-recovery.ts";
import type { FailureDetails } from "./error-shape.ts";

export type Format = "md" | "json" | "table";
type ExitCode = Parameters<typeof exitStatus>[0];

export class CliFailure extends Error {
  constructor(
    readonly exitCode: ExitCode,
    readonly code: string,
    message: string,
    readonly details?: FailureDetails,
    readonly humanDetails?: (format: Exclude<Format, "json">) => string,
    readonly expiredSession = false,
    readonly stream?: "stdout" | "stderr",
  ) {
    super(message);
  }
}

/** The server knows the credential and does not let it do this. `reason` is the server's own word for why. */
class ForbiddenFailure extends CliFailure {
  constructor(readonly reason: string | undefined) {
    super(
      3,
      "auth_required",
      "invalid or expired session",
      undefined,
      undefined,
      true,
    );
  }
}

/** A failure whose report the command already wrote; it only sets the exit code. */
export class PrintedFailure extends CliFailure {}

export const invalidArgs = (message: string) =>
  new CliFailure(2, "invalid_args", message);

// Candidate 15's answer, and the rewrite's, when the Profile a command names is not one the credential can
// use: an absent Profile and a Profile of another Token read the same.
export const profileNotFound = (remote?: string) =>
  new CliFailure(
    3,
    "not_found",
    remote === undefined || remote.toLowerCase() === "local"
      ? "Profile not found; run todo init --profile <name>"
      : `Profile not found on ${remote}; run todo profile list --remote ${remote} and pass one with --profile`,
  );

// The server refused the user's real operation because the credential does not reach the Profile the
// command named: HTTP 403, `Forbidden`, message `profile_scope`. The CLI never decides that itself (the L3's
// ruling, 2026-11-22 02:06): the one gateway does, and records the refusal. This is the only place that
// reads the refusal, and `asCliFailure` consults it before it maps any other 403 to `auth_required`.
export function profileScopeRefusal(error: unknown, remote?: string) {
  if (!(error instanceof HttpRefusal) || error.status !== 403) return undefined;
  const refusal = Schema.decodeUnknownOption(Forbidden)(error.body);
  return Option.isSome(refusal) && refusal.value.message === "profile_scope"
    ? profileNotFound(remote)
    : undefined;
}

/** Enriches an expired-Session HTTP failure with the command needed to sign in again. */
export function attachAuthRecovery(
  failure: CliFailure,
  selection: AuthSelection,
): CliFailure {
  const remote = selectedRemote(selection);
  if (failure instanceof ForbiddenFailure && remote !== undefined)
    return new CliFailure(
      failure.exitCode,
      failure.code,
      forbiddenMessage(remote, selection, failure.reason),
    );
  if (
    !failure.expiredSession ||
    failure.code !== "auth_required" ||
    failure.message !== "invalid or expired session"
  ) {
    return failure;
  }
  return new CliFailure(
    failure.exitCode,
    failure.code,
    expiredSessionMessage(selection),
    failure.details,
    failure.humanDetails,
    false,
    failure.stream,
  );
}

export function asCliFailure(error: unknown, selection?: AuthSelection) {
  if (error instanceof CliFailure) {
    return selection ? attachAuthRecovery(error, selection) : error;
  }
  if (error instanceof ClientFailure)
    return new CliFailure(error.exitCode, error.code, error.message);
  const scope = profileScopeRefusal(error, selection?.remote);
  if (scope) return scope;
  if (error instanceof HttpRefusal) {
    if (error.status === 401 || error.status === 403) {
      const refused =
        error.status === 403
          ? new ForbiddenFailure(
              Option.getOrUndefined(
                Schema.decodeUnknownOption(Forbidden)(error.body),
              )?.message,
            )
          : new CliFailure(
              3,
              "auth_required",
              "invalid or expired session",
              undefined,
              undefined,
              true,
            );
      return selection ? attachAuthRecovery(refused, selection) : refused;
    }
    if (error.status === 404) return profileNotFound(selection?.remote);
    if (error.status === 400 || error.status === 422)
      return invalidArgs(
        "The Todo server refused the request. Check todo --help.",
      );
  }
  return (
    fileFailure(error) ??
    new CliFailure(1, "runtime_error", "The Todo command failed.")
  );
}

/** Names the file that the operating system refused, and why: neither can be guessed from a general text. */
function fileFailure(error: unknown) {
  if (
    !(error instanceof Error) ||
    !("path" in error && typeof error.path === "string") ||
    !("code" in error && typeof error.code === "string")
  )
    return undefined;
  const reason = reasons[error.code] ?? error.code;
  return new CliFailure(
    1,
    "runtime_error",
    `The Todo command failed at ${error.path}: ${reason}.`,
  );
}

const reasons: Readonly<Record<string, string>> = {
  EACCES: "permission denied",
  EPERM: "the operation is not permitted",
  EROFS: "the disk is read-only",
  ENOSPC: "the disk is full",
  ENOENT: "it does not exist",
  ENOTDIR: "a part of the path is not a folder",
  EISDIR: "it is a folder",
  ELOOP: "it is a link",
  EEXIST: "it exists already",
};

const errorFields = {
  generated_at: Schema.String,
  code: Schema.String,
  message: Schema.String,
  details: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
};

const errorWithExit = <const C extends ExitCode>(code: C) =>
  Schema.Struct({
    ...errorFields,
    exit_code: Schema.Literal(code),
    exit_meaning: Schema.Literal(exitStatus(code).exit_meaning),
  });

export const ErrorResponse = Schema.Union([
  errorWithExit(0),
  errorWithExit(1),
  errorWithExit(2),
  errorWithExit(3),
  errorWithExit(4),
]);

export const iso = (value: string) => value.replace(/\.000Z$/u, "Z");
export const generatedAt = () => iso(new Date().toISOString());
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Adds the remote host that a command wrote to, as the last key of the report that `printJson` or `printCompact` made.
 * The published shapes stay as they are, because a report about this computer never has it.
 */
export const withHost = (report: string, host: string) =>
  report
    .replace(/\n\}\n$/u, `,\n  "host": ${JSON.stringify(host)}\n}\n`)
    .replace(/([^\n])\}\n$/u, `$1,"host":${JSON.stringify(host)}}\n`);

/**
 * Candidate 15's `encodeResponse`: the response through its schema, so a key the schema does not name is dropped. Every
 * command that prints a decoded server object prints it through here, with a shape from output-shapes.ts.
 */
export const printJson = <S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: S["Type"],
) => json(Schema.encodeSync(schema)(value));

/** The same, on one line: candidate 15's `rm` report is `JSON.stringify`'d, not indented, when it has no position. */
export const printCompact = <S extends Schema.ConstraintEncoder<unknown>>(
  schema: S,
  value: S["Type"],
) => `${JSON.stringify(Schema.encodeSync(schema)(value))}\n`;

export function terminalSafe(text: string) {
  let safe = "";
  for (const character of text) {
    const code = character.charCodeAt(0);
    const unsafe =
      (code < 32 && code !== 9 && code !== 10) ||
      (code >= 127 && code <= 159) ||
      code === 0x061c ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2060 && code <= 0x2069) ||
      code === 0xfeff;
    safe += unsafe ? `\\u${code.toString(16).padStart(4, "0")}` : character;
  }
  return safe;
}

const ESC_CSI = "\u001b[";

/**
 * Sanitizes trusted CLI help output while preserving strict ANSI SGR styling
 * sequences (`ESC [ <params> m`). Every other control byte and non-SGR escape
 * sequence is escaped via `terminalSafe`.
 */
export function terminalSafeSgr(text: string): string {
  let safe = "";
  let index = 0;
  while (index < text.length) {
    const esc = text.indexOf(ESC_CSI, index);
    if (esc < 0) {
      safe += terminalSafe(text.slice(index));
      break;
    }
    if (esc > index) safe += terminalSafe(text.slice(index, esc));
    let end = esc + 2;
    while (end < text.length) {
      const code = text.charCodeAt(end);
      if ((code >= 48 && code <= 57) || code === 59) {
        end++;
        continue;
      }
      break;
    }
    if (end < text.length && text.charCodeAt(end) === 109) {
      safe += text.slice(esc, end + 1);
      index = end + 1;
    } else {
      safe += terminalSafe(text.slice(esc, esc + 1));
      index = esc + 1;
    }
  }
  return safe;
}
