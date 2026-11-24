import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  type BatchEditRow,
  ImportRequest,
  type ImportRow,
  type ProfileSummary,
} from "@todo/contract";
import { Effect, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import {
  parseBatchEditText,
  parseImportText,
  renderBatchEdit,
  renderImport,
} from "./bulk-shape.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import {
  BATCH_EDIT_ITEM_FIELDS,
  IMPORT_ITEM_FIELDS,
  resolveFieldOptions,
} from "./field-selection.ts";
import { asCliFailure, invalidArgs, PrintedFailure } from "./output.ts";
import { withGuide } from "./reference.ts";
import { optionalString } from "./task-input.ts";
import { scopedTask, type TaskSettings, taskNotFound } from "./task-scope.ts";

const defaultRead = (file: string) =>
  readFileSync(file === "-" ? 0 : file, "utf8");

type RowProfile = Pick<typeof ProfileSummary.Type, "id" | "name">;

function rewriteBatchNotFound(
  cfg: TaskSettings,
  profile: RowProfile,
  row: typeof BatchEditRow.Type,
): typeof BatchEditRow.Type {
  if (row.outcome !== "rejected" || row.error.code !== "not_found") return row;
  const cli = taskNotFound(
    cfg,
    row.error.details.profile ?? profile,
    row.task_id,
  );
  const details = cli.details as {
    readonly profile: RowProfile;
    readonly task_id: string;
    readonly recovery: string;
  };
  return {
    ...row,
    error: {
      ...row.error,
      message: cli.message,
      details: {
        ...row.error.details,
        ...details,
      },
    },
  };
}

function rewriteImportNotFound(
  cfg: TaskSettings,
  profile: RowProfile,
  row: typeof ImportRow.Type,
): typeof ImportRow.Type {
  if (row.outcome !== "rejected" || row.error.code !== "not_found") return row;
  const targetId = row.task_id ?? row.error.details?.task_id ?? null;
  if (targetId === null) return row;
  const cli = taskNotFound(
    cfg,
    row.error.details?.profile ?? profile,
    targetId,
  );
  const details = cli.details as {
    readonly profile: RowProfile;
    readonly task_id: string;
    readonly recovery: string;
  };
  return {
    ...row,
    error: {
      ...row.error,
      message: cli.message,
      details: {
        current_version: row.error.details?.current_version ?? null,
        ...row.error.details,
        ...details,
      },
    },
  };
}

function batchExit(items: readonly (typeof BatchEditRow.Type)[]): 2 | 3 | 4 {
  if (
    items.some(
      (row) => row.outcome === "rejected" && row.error.code === "occ_conflict",
    )
  )
    return 4;
  if (
    items.some(
      (row) => row.outcome === "rejected" && row.error.code === "not_found",
    )
  )
    return 3;
  return 2;
}

/** `batch-edit` and `import` commands (`d9a9ef9a:apps/cli/src/main.ts:1215-1279, 2113-2155`). */
export function bulkCommands(
  host: CommandHost,
  readText: (file: string) => string = defaultRead,
) {
  const batchEdit = Command.make(
    "batch-edit",
    {
      file: Argument.String("file"),
      dryRun: booleanFlag("dry-run"),
      fields: optionalString("fields"),
      compact: booleanFlag("compact"),
    },
    ({ file, dryRun, fields, compact }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const selection = yield* Effect.try({
          try: () =>
            resolveFieldOptions(fields, compact, BATCH_EDIT_ITEM_FIELDS),
          catch: asCliFailure,
        });
        const report = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope, profile }) => {
              let body: ReturnType<typeof parseBatchEditText>;
              try {
                body = parseBatchEditText(readText(file));
              } catch (error) {
                throw invalidArgs(
                  `Cannot read batch edit. Supply Task ids, from_version and one shared changes field. Check todo schema batch-edit-input. ${String(error)}`,
                );
              }
              const raw = await scope.request(
                (api) =>
                  api.tasks.batchEdit({
                    params: { profile: profile.id },
                    payload: {
                      ...body,
                      dry_run: dryRun || body.dry_run || false,
                    },
                  }),
                host.trace.request(),
              );
              return {
                ...raw,
                items: raw.items.map((row) =>
                  rewriteBatchNotFound(cfg, profile, row),
                ),
              };
            }),
          catch: asCliFailure,
        });
        const failed = report.totals.rejected > 0;
        yield* host.write(
          renderBatchEdit(report, cfg.format, selection),
          process.stdout,
          !failed,
        );
        if (failed)
          return yield* Effect.fail(
            new PrintedFailure(
              batchExit(report.items),
              "batch_edit_failed",
              "Batch edit failed.",
            ),
          );
      }),
  ).pipe(withGuide("batch-edit"));

  const importCommand = Command.make(
    "import",
    {
      file: Argument.String("file"),
      dryRun: booleanFlag("dry-run"),
      closeMissing: booleanFlag("close-missing"),
      fields: optionalString("fields"),
      compact: booleanFlag("compact"),
    },
    ({ file, dryRun, closeMissing, fields, compact }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const selection = yield* Effect.try({
          try: () => resolveFieldOptions(fields, compact, IMPORT_ITEM_FIELDS),
          catch: asCliFailure,
        });
        const report = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope, profile }) => {
              let payload: ImportRequest;
              try {
                const items = parseImportText(readText(file));
                payload = Schema.decodeUnknownSync(ImportRequest)({
                  items,
                  file_name: file === "-" ? "stdin" : basename(file) || file,
                  dry_run: dryRun,
                  close_missing: closeMissing,
                });
              } catch (error) {
                throw invalidArgs(`Cannot read import file: ${String(error)}`);
              }
              const raw = await scope.request(
                (api) =>
                  api.tasks.importTasks({
                    params: { profile: profile.id },
                    payload,
                  }),
                host.trace.request(),
              );
              return {
                ...raw,
                items: raw.items.map((row) =>
                  rewriteImportNotFound(cfg, profile, row),
                ),
              };
            }),
          catch: asCliFailure,
        });
        const failed = report.totals.rejected > 0;
        yield* host.write(
          renderImport(report, cfg.format, selection),
          process.stdout,
          !failed,
        );
        if (failed) {
          const exit = report.items.some(
            (row) =>
              row.outcome === "rejected" && row.error.code === "occ_conflict",
          )
            ? 4
            : 2;
          return yield* Effect.fail(
            new PrintedFailure(exit, "import_failed", "Import failed."),
          );
        }
      }),
  ).pipe(withGuide("import"));

  return [batchEdit, importCommand] as const;
}
