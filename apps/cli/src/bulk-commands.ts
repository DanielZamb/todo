import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  type BatchEditRow,
  ImportRequest,
  type ImportRow,
  type ProfileSummary,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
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
import {
  asCliFailure,
  CliFailure,
  invalidArgs,
  PrintedFailure,
} from "./output.ts";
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

type TaskScope = Parameters<Parameters<typeof scopedTask>[2]>[0]["scope"];

/** The Project a flag names, by id or by name. An unknown one is refused: a scope that matches nothing would hide a typo. */
async function projectId(
  host: CommandHost,
  scope: TaskScope,
  profile: RowProfile["id"],
  named: string,
) {
  const profiles = await scope.request(
    (api) => api.reads.profiles({ query: { include_projects: "true" } }),
    host.trace.request(),
  );
  const projects = profiles.find(({ id }) => id === profile)?.projects ?? [];
  const found =
    projects.find(({ id }) => id === named) ??
    projects.find(({ name }) => name === named);
  if (!found)
    throw new CliFailure(
      3,
      "not_found",
      `Project ${JSON.stringify(named)} not found; run todo profile list --projects`,
    );
  return found.id;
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
      closeProject: optionalString("close-missing-project"),
      closePrefix: optionalString("close-missing-prefix"),
      addDependencies: booleanFlag("add-dependencies"),
      fields: optionalString("fields"),
      compact: booleanFlag("compact"),
    },
    ({
      file,
      dryRun,
      closeMissing,
      closeProject,
      closePrefix,
      addDependencies,
      fields,
      compact,
    }) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const selection = yield* Effect.try({
          try: () => resolveFieldOptions(fields, compact, IMPORT_ITEM_FIELDS),
          catch: asCliFailure,
        });
        const inProject = Option.getOrUndefined(closeProject);
        const withPrefix = Option.getOrUndefined(closePrefix);
        const scoped = inProject !== undefined || withPrefix !== undefined;
        if (scoped && !closeMissing)
          return yield* Effect.fail(
            invalidArgs(
              "--close-missing-project and --close-missing-prefix need --close-missing",
            ),
          );
        const report = yield* Effect.tryPromise({
          try: () =>
            scopedTask(host, cfg, async ({ scope, profile }) => {
              const project_id =
                inProject === undefined
                  ? undefined
                  : await projectId(host, scope, profile.id, inProject);
              let payload: ImportRequest;
              try {
                const items = parseImportText(readText(file));
                payload = Schema.decodeUnknownSync(ImportRequest)({
                  items,
                  file_name: file === "-" ? "stdin" : basename(file) || file,
                  dry_run: dryRun,
                  close_missing: closeMissing,
                  ...(scoped && {
                    close_missing_scope: {
                      ...(project_id !== undefined && { project_id }),
                      ...(withPrefix !== undefined && {
                        external_id_prefix: withPrefix,
                      }),
                    },
                  }),
                  ...(addDependencies && { depends_on_mode: "add" }),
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
