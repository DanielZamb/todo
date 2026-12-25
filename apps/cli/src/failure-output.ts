import { exitStatus } from "@todo/contract";
import type { CliError } from "effect/cli";
import { CliErrorResponse } from "./error-shape.ts";
import {
  type CliFailure,
  type Format,
  generatedAt,
  PrintedFailure,
  printJson,
} from "./output.ts";

/** Commands that ask for a passphrase or an Access Token, so that a word too many can be the secret itself. */
const secretCommands = new Set([
  "init",
  "login",
  "reset-passphrase",
  "remote.token",
]);

/** An Access Token or a Session, also one that was cut short or has a wrong character in it. */
export const hideCredentials = (text: string) =>
  text.replace(/(tok|ses)_[\w-]{8,}/giu, "$1_[hidden]");

/** What the parser says about a command line. A log or a screen can keep it, so it repeats no secret from there. */
export function parserMessage(
  error: CliError.CliError,
  command: string | undefined,
) {
  if (error._tag !== "ShowHelp") return hideCredentials(String(error));
  const messages = error.errors.map((each) =>
    each._tag === "UnexpectedArgument" &&
    command !== undefined &&
    secretCommands.has(command)
      ? `todo ${command.replace(".", " ")} got a word too many, which is not shown because it can be a secret. The command asks for its secret, or reads it from stdin`
      : hideCredentials(each.message),
  );
  return messages.join("; ") || "a subcommand is required; run todo --help";
}

/** What a failed command writes to stdout: candidate 15's `ErrorResponse`, its `details` cut to the schema. */
export function renderFailure(failure: CliFailure, format: Format) {
  if (failure instanceof PrintedFailure) return "";
  const { exitCode, code, message, details } = failure;
  const status = exitStatus(exitCode);
  const line = `error ${exitCode} - ${status.exit_meaning}`;
  if (format === "json")
    return printJson(CliErrorResponse, {
      generated_at: generatedAt(),
      code,
      message,
      ...(details && { details }),
      ...status,
    });
  const extra = failure.humanDetails?.(format) ?? "";
  if (format === "table")
    return `${line}\nERROR\t${code}\t${message}\n${extra}`;
  return `# Error\n\n${line}\n\n- code: ${code}\n- message: ${message}\n${extra}`;
}
