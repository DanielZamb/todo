import { exitStatus } from "@todo/contract";
import { CliErrorResponse } from "./error-shape.ts";
import {
  type CliFailure,
  type Format,
  generatedAt,
  PrintedFailure,
  printJson,
} from "./output.ts";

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
