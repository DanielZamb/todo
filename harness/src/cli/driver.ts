import { Schema } from "effect";
import type { runGroupBytes } from "../process-group.ts";
import type { ScenarioDriver } from "../scenario-runner.ts";

type ProcessResult = Awaited<ReturnType<typeof runGroupBytes>>;

export type CliSession = {
  cliBytes(
    argv: readonly string[],
    options: { stdin?: string; signal: AbortSignal },
  ): Promise<ProcessResult>;
};

export type CliBytes = {
  readonly encoding: "utf8" | "base64";
  readonly data: string;
};

export type CliEvidence = {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: CliBytes;
  readonly stderr: CliBytes;
};

const decodeInput = Schema.decodeUnknownSync(
  Schema.Struct({
    argv: Schema.Array(Schema.String),
    stdin: Schema.optionalKey(Schema.String),
    output: Schema.Literals(["json", "bytes"]),
  }),
  { onExcessProperty: "error" },
);
const decodeJson = Schema.decodeUnknownSync(Schema.Json);
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function encodeBytes(bytes: Buffer): CliBytes {
  try {
    return { encoding: "utf8", data: utf8.decode(bytes) };
  } catch {
    return { encoding: "base64", data: bytes.toString("base64") };
  }
}

function readJson(stdout: CliBytes): Schema.Json {
  if (stdout.encoding !== "utf8")
    throw new Error("CLI stdout is not valid UTF-8");
  try {
    return decodeJson(JSON.parse(stdout.data));
  } catch {
    throw new Error("CLI stdout is not valid JSON");
  }
}

export function cliDriver(
  onEvidence?: (evidence: CliEvidence) => void | Promise<void>,
): ScenarioDriver<CliSession> {
  return async ({ session, input, signal, recordEvidence }) => {
    let step: ReturnType<typeof decodeInput>;
    try {
      step = decodeInput(input);
    } catch {
      throw new Error("Invalid CLI Driver input");
    }
    if (step.argv.some((arg) => arg.includes("\0")))
      throw new Error("CLI argv may not contain NUL");
    const {
      exitCode,
      signal: statusSignal,
      stdoutBytes,
      stderrBytes,
    } = await session.cliBytes(step.argv, {
      signal,
      ...(step.stdin !== undefined && { stdin: step.stdin }),
    });
    const stdout = encodeBytes(stdoutBytes);
    const stderr = encodeBytes(stderrBytes);
    const status = { exitCode, signal: statusSignal };
    const evidence = { ...status, stdout, stderr };
    recordEvidence?.(evidence);
    await onEvidence?.(evidence);
    return {
      ...status,
      output:
        step.output === "json"
          ? { kind: "json", value: readJson(stdout), stderr }
          : { kind: "bytes", stdout, stderr },
    };
  };
}
