import { ClientFailure } from "@todo/client-core";
import { exitStatus } from "@todo/contract";
import { Schema } from "effect";

export type Format = "md" | "json" | "table";
type ExitCode = Parameters<typeof exitStatus>[0];

export class CliFailure extends Error {
  constructor(
    readonly exitCode: ExitCode,
    readonly code: string,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
  }
}

export const invalidArgs = (message: string) =>
  new CliFailure(2, "invalid_args", message);

export function asCliFailure(error: unknown) {
  if (error instanceof CliFailure) return error;
  if (error instanceof ClientFailure)
    return new CliFailure(error.exitCode, error.code, error.message);
  return new CliFailure(1, "runtime_error", "The Todo command failed.");
}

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

export const generatedAt = () => new Date().toISOString();
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

export function renderFailure(failure: CliFailure, format: Format) {
  const { exitCode, code, message, details } = failure;
  const status = exitStatus(exitCode);
  const line = `error ${exitCode} - ${status.exit_meaning}`;
  if (format === "json")
    return json({
      ...status,
      generated_at: generatedAt(),
      code,
      message,
      ...(details && { details }),
    });
  if (format === "table") return `${line}\nERROR\t${code}\t${message}\n`;
  return `# Error\n\n${line}\n\n- code: ${code}\n- message: ${message}\n`;
}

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
