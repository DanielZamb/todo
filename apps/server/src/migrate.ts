import { isAbsolute } from "node:path";
import {
  type MigrateOptions,
  type MigrationReceipt,
  MigrationRefusal,
  migrateLegacyStore,
  type VerifyOptions,
  verifyMigratedStore,
} from "@todo/store";
import { initializeEngine } from "./initialize-engine.ts";

export interface ParsedMigrateArgs {
  readonly sourcePath: string;
  readonly targetPath: string;
  readonly sourceAttachmentsDir?: string | undefined;
  readonly targetAttachmentsDir?: string | undefined;
  readonly dryRun: boolean;
  readonly verifyOnly: boolean;
  readonly allowMissingAttachments: boolean;
  readonly json: boolean;
}

const migrateUsage =
  "Usage: todo-server migrate --source <abs-path> --target <abs-path> [--source-attachments <abs-path>] [--target-attachments <abs-path>] [--dry-run] [--verify-only] [--allow-missing-attachments] [--json]";

export function parseMigrateArgs(
  args: readonly string[],
):
  | { readonly kind: "ok"; readonly options: ParsedMigrateArgs }
  | { readonly kind: "error"; readonly message: string } {
  let sourcePath: string | undefined;
  let targetPath: string | undefined;
  let sourceAttachmentsDir: string | undefined;
  let targetAttachmentsDir: string | undefined;
  let dryRun = false;
  let verifyOnly = false;
  let allowMissingAttachments = false;
  let json = false;

  const fail = (message: string) => ({ kind: "error", message }) as const;

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === undefined) continue;
    const takeValue = (flag: string) => {
      const value = args[i + 1];
      if (value === undefined || value.length === 0 || value.startsWith("-")) {
        return { error: `${flag} requires an absolute path value` } as const;
      }
      i++;
      if (!isAbsolute(value)) {
        return { error: `${flag} must be an absolute path: ${value}` } as const;
      }
      return { value } as const;
    };

    switch (token) {
      case "--source": {
        if (sourcePath !== undefined) return fail("Duplicate --source flag");
        const next = takeValue("--source");
        if ("error" in next) return fail(next.error);
        sourcePath = next.value;
        break;
      }
      case "--target": {
        if (targetPath !== undefined) return fail("Duplicate --target flag");
        const next = takeValue("--target");
        if ("error" in next) return fail(next.error);
        targetPath = next.value;
        break;
      }
      case "--source-attachments": {
        if (sourceAttachmentsDir !== undefined)
          return fail("Duplicate --source-attachments flag");
        const next = takeValue("--source-attachments");
        if ("error" in next) return fail(next.error);
        sourceAttachmentsDir = next.value;
        break;
      }
      case "--target-attachments": {
        if (targetAttachmentsDir !== undefined)
          return fail("Duplicate --target-attachments flag");
        const next = takeValue("--target-attachments");
        if ("error" in next) return fail(next.error);
        targetAttachmentsDir = next.value;
        break;
      }
      case "--dry-run":
        dryRun = true;
        break;
      case "--verify-only":
        verifyOnly = true;
        break;
      case "--allow-missing-attachments":
        allowMissingAttachments = true;
        break;
      case "--json":
        json = true;
        break;
      default:
        return fail(`Unknown or unexpected migrate argument: ${token}`);
    }
  }

  if (sourcePath === undefined || targetPath === undefined) {
    return fail(migrateUsage);
  }
  if (dryRun && verifyOnly) {
    return fail("--dry-run and --verify-only cannot be used together");
  }
  return {
    kind: "ok",
    options: {
      sourcePath,
      targetPath,
      sourceAttachmentsDir,
      targetAttachmentsDir,
      dryRun,
      verifyOnly,
      allowMissingAttachments,
      json,
    },
  };
}

export function formatMigrateHuman(receipt: MigrationReceipt) {
  const modeLabel =
    receipt.mode === "dry_run"
      ? "Dry-run audit"
      : receipt.mode === "verify_only"
        ? "Verification"
        : "Migration";
  const lines = [
    `${modeLabel} complete (schema v${receipt.target.schema_version})`,
    `Source: ${receipt.source.path} (unchanged=${receipt.source.unchanged}, sha256=${receipt.source.db_post_sha256})`,
    `Target: ${receipt.target.path} (generation=${receipt.target.public_generation}${receipt.target.sha256 ? `, sha256=${receipt.target.sha256}` : ""})`,
    `History: ${receipt.op_log.total} op_log rows (committed=${receipt.op_log.committed}, rejected=${receipt.op_log.rejected}, actor_kind=${receipt.op_log.actor_kind_backfill})`,
    `Profiles: ${receipt.profiles.total} total (${receipt.profiles.live} live, ${receipt.profiles.deleted} deleted)`,
    `Projections: ${receipt.projections.tasks_total} tasks (${receipt.projections.tasks_live} live, ${receipt.projections.tasks_deleted} deleted), ${receipt.projections.series} series, ${receipt.projections.projects} projects, ${receipt.projections.tags} tags, ${receipt.projections.task_dependencies} dependencies, ${receipt.projections.task_history_keys} history keys`,
    `Purged: ${receipt.purged.db_count} tasks (journal=${receipt.purged.journal_count}, healed=${receipt.purged.healed_from_journal.length})`,
    `Auth: owner=${receipt.auth.has_owner}, tokens=${receipt.auth.tokens_migrated}, sessions_omitted=${receipt.auth.sessions_omitted}`,
    `Attachments: copied=${receipt.attachments.copied_count} (${receipt.attachments.copied_bytes} B), missing_active=${receipt.attachments.missing_active_count}, missing_historical=${receipt.attachments.missing_historical_count}, orphaned_skipped=${receipt.attachments.orphaned_skipped_count}`,
    receipt.baseline_snapshot
      ? `Baseline snapshot: ${receipt.baseline_snapshot.id} (${receipt.baseline_snapshot.reason}, seq=${receipt.baseline_snapshot.seq})`
      : "Baseline snapshot: none",
  ];
  for (const warning of receipt.warnings) lines.push(`Warning: ${warning}`);
  return `${lines.join("\n")}\n`;
}

export interface MigrateDeps {
  readonly initEngine?: typeof initializeEngine;
  readonly migrate?: (options: MigrateOptions) => MigrationReceipt;
  readonly verify?: (options: VerifyOptions) => MigrationReceipt;
}

export function executeMigrate(
  args: readonly string[],
  deps: MigrateDeps = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const parsed = parseMigrateArgs(args);
  if (parsed.kind === "error") {
    return {
      exitCode: 2,
      stdout: "",
      stderr: `todo-server: ${parsed.message}\n`,
    };
  }
  try {
    (deps.initEngine ?? initializeEngine)();
  } catch (error) {
    return {
      exitCode: 78,
      stdout: "",
      stderr: `todo-server: ${error instanceof Error ? error.message : String(error)}\n`,
    };
  }

  const opts = parsed.options;
  try {
    const receipt = opts.verifyOnly
      ? (deps.verify ?? verifyMigratedStore)({
          sourcePath: opts.sourcePath,
          targetPath: opts.targetPath,
          sourceAttachmentsDir: opts.sourceAttachmentsDir,
          targetAttachmentsDir: opts.targetAttachmentsDir,
          allowMissingAttachments: opts.allowMissingAttachments,
        })
      : (deps.migrate ?? migrateLegacyStore)({
          sourcePath: opts.sourcePath,
          targetPath: opts.targetPath,
          sourceAttachmentsDir: opts.sourceAttachmentsDir,
          targetAttachmentsDir: opts.targetAttachmentsDir,
          dryRun: opts.dryRun,
          allowMissingAttachments: opts.allowMissingAttachments,
        });
    return {
      exitCode: 0,
      stdout: opts.json
        ? `${JSON.stringify(receipt, null, 2)}\n`
        : formatMigrateHuman(receipt),
      stderr: "",
    };
  } catch (error) {
    const exitCode = error instanceof MigrationRefusal ? error.exitCode : 1;
    const message = error instanceof Error ? error.message : String(error);
    return {
      exitCode,
      stdout: "",
      stderr: `todo-server: ${message}\n`,
    };
  }
}

export function runMigrateCommand(args: readonly string[]) {
  const result = executeMigrate(args);
  if (result.stdout.length > 0) process.stdout.write(result.stdout);
  if (result.stderr.length > 0) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
