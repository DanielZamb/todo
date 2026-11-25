export const BATCH_NAMES = [
  "flag-matrix",
  "argv-refusals",
  "commands-and-help",
  "errors-and-exit",
  "task-version-parity",
] as const;

export type BatchName = (typeof BATCH_NAMES)[number];

export interface CliInvocationResult {
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface CliRunOptions {
  readonly stdin?: string;
  readonly envOverrides?: Readonly<Record<string, string | undefined>>;
  readonly includeServerFlag?: boolean;
}

export interface CliSideRunner {
  readonly side: "candidate" | "rewrite";
  readonly home: string;
  readonly database: string;
  readonly port: number;
  readonly serverUrl: string;
  readonly profileName: string;
  runCli(
    args: readonly string[],
    options?: CliRunOptions,
  ): Promise<CliInvocationResult>;
  writeTempFile(relativeName: string, contents: string): string;
}

export interface CliPairContext {
  readonly candidate: CliSideRunner;
  readonly rewrite: CliSideRunner;
  readonly outDir: string;
}

export interface RowCheckResult {
  readonly id: string;
  readonly batch: BatchName;
  readonly scenario: string;
  readonly status: "pass" | "fail";
  readonly detail: string;
  readonly probeArgs?: readonly string[];
}

export interface BatchRunReport {
  readonly batch: BatchName;
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly results: readonly RowCheckResult[];
}

export type HelpClassification =
  | "exact-byte-match"
  | "volatile-only-match"
  | "approved-difference-candidate"
  | "regression";

export interface HelpDiffEntry {
  readonly command: string;
  readonly format: "text" | "json";
  readonly candidateExit: number | null;
  readonly rewriteExit: number | null;
  readonly candidateSha256: string;
  readonly rewriteSha256: string;
  readonly classification: HelpClassification;
  readonly reason: string;
  readonly detail?: string;
}

export interface SchemaDiffEntry {
  readonly command: string;
  readonly candidateExit: number | null;
  readonly rewriteExit: number | null;
  readonly candidateSha256: string;
  readonly rewriteSha256: string;
  readonly classification: HelpClassification;
  readonly reason: string;
  readonly detail?: string;
}

export interface E1e1341aAuditReport {
  readonly pin: "e1e1341a";
  readonly commandsChecked: number;
  readonly helpEntries: readonly HelpDiffEntry[];
  readonly schemaEntries: readonly SchemaDiffEntry[];
  readonly summary: {
    readonly exactByteMatch: number;
    readonly volatileOnlyMatch: number;
    readonly approvedDifferenceCandidate: number;
    readonly regression: number;
  };
}

const VOLATILE_KEYS = new Set([
  "generated_at",
  "created_at",
  "updated_at",
  "issued_at",
  "expires_at",
  "occurred_at",
]);

/** Parse CLI stdout as JSON, failing with a concise context message if malformed. */
export function parseJsonStdout(result: CliInvocationResult): unknown {
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(
      `Invalid JSON on exit=${result.exitCode}: ${error instanceof Error ? error.message : String(error)}; stdout=${result.stdout.slice(0, 200)}`,
    );
  }
}

/** Recursively normalize volatile timestamp fields for structural JSON comparisons. */
export function stripVolatileFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripVolatileFields);
  if (value !== null && typeof value === "object") {
    const sorted = Object.entries(value as Record<string, unknown>).sort(
      ([left], [right]) => left.localeCompare(right, "en"),
    );
    const out: Record<string, unknown> = {};
    for (const [key, entryValue] of sorted) {
      out[key] = VOLATILE_KEYS.has(key)
        ? "<volatile>"
        : stripVolatileFields(entryValue);
    }
    return out;
  }
  return value;
}
