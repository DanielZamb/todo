import {
  closesWhenMissing,
  type ImportRequest,
  importHasWork,
  planImport,
  TaskId,
  type Version,
} from "@todo/domain";
import { Schema } from "effect";
import {
  type AuthorityOptions,
  instant,
  type ProfileAccess,
} from "../authority/model.ts";
import { readDependencies } from "../projection/dependencies.ts";
import { readProfileTasks } from "../projection/tasks.ts";
import {
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import { createOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import { type Store, withStorePreview } from "../sqlite/store.ts";
import { admitBulkWrite } from "./bulk-admission.ts";
import { cancelMissingImport } from "./import-cancellation.ts";
import {
  type ImportError,
  ImportRefusal,
  itemRefusal,
  rejectImport,
} from "./import-refusal.ts";
import { applyImportRow } from "./import-row.ts";
import { withImportWriter } from "./import-writer.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { publishTaskCommit } from "./publication.ts";
import { Refusal } from "./rejection.ts";

const decodeId = Schema.decodeUnknownSync(TaskId);

type Row = {
  readonly external_id: string;
  readonly task_id: TaskId | null;
  readonly from_version: Version | null;
  readonly changed_fields: readonly string[];
} & (
  | { readonly outcome: "created" | "updated" | "unchanged" }
  | { readonly outcome: "rejected"; readonly error: ImportError }
);

export async function appendImport(
  store: Store,
  request: ProfileAccess,
  input: ImportRequest,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void | Promise<void>,
) {
  const now = options.now ?? Date.now;
  const clock = () => instant(now());
  const dry_run = input.dry_run === true;
  const access = admitBulkWrite(store, request, dry_run, options);
  if (access.kind === "auth_refused" || access.kind === "profile_deleted")
    return access;

  const payload = structuredClone(input);
  const hasWork = importHasWork(payload);
  if (access.kind === "profile_absent") {
    return hasWork
      ? ({ kind: "absent_profile_with_work" } as const)
      : importReport(clock(), dry_run, [], undefined);
  }
  const { generation, image, profile } = access;
  const scope = payload.close_missing_scope;
  let snapshot_id: string | undefined;
  if (!dry_run) {
    const willCloseLiveTasks =
      !hasWork &&
      payload.close_missing === true &&
      payload.close_missing_candidates === undefined &&
      store
        .readCut((reader) => readProfileTasks(reader, profile))
        .value.some((task) => closesWhenMissing(task, scope));
    if (hasWork || willCloseLiveTasks)
      snapshot_id = createOwnerSnapshot(
        store,
        `before import ${payload.file_name ?? "request"}`,
        now,
      ).id;
  }

  async function execute(target: Store) {
    const cut = target.readCut((reader) => ({
      tasks: readProfileTasks(reader, profile),
      edges: readDependencies(reader, profile),
    }));
    if (cut.marker.generation !== generation)
      return { kind: "stale_generation" } as const;
    const initial = cut.value.tasks;
    const plan = planImport(
      profile,
      initial,
      cut.value.edges,
      payload.items,
      clock(),
      () => decodeId(crypto.randomUUID()),
      payload.depends_on_mode,
    );
    const rows: Row[] = [];
    let position: PublicPosition | undefined;
    let rejected = false;
    async function publish(committed: PublicPosition | undefined) {
      if (dry_run || !committed) return;
      position = committed;
      if (!wake) return;
      const result = await publishTaskCommit(
        store,
        profile,
        generation,
        { credential: request.credential, now, observe: options.observe },
        wake,
      );
      if (result.kind !== "publish") return result;
    }
    for (const planned of plan.order) {
      const spans = appendObservations(observe);
      const { index, raw, external_id, before, item, submittedVersion } =
        planned;
      const base = {
        external_id,
        task_id: before?.id ?? null,
        from_version: before?.version ?? null,
      };
      const duplicate = plan.duplicates.has(external_id);
      const apply = () => {
        if (!item || duplicate)
          throw new ImportRefusal("validation", {
            exit: 2,
            code: "invalid_args",
            message: duplicate
              ? "Each external id must occur once in the file."
              : "Task does not match import-item. Check todo schema import-item.",
          });
        return withImportWriter(
          target,
          request,
          generation,
          options,
          (writer, actor) => {
            const result = applyImportRow(
              writer,
              actor,
              { ...planned, item },
              plan,
              generation,
              clock,
              spans,
            );
            const outcome =
              before === null
                ? "created"
                : result.changedFields.length > 0
                  ? "updated"
                  : "unchanged";
            return {
              row: {
                ...base,
                task_id: dry_run && before === null ? null : result.task.id,
                outcome,
                changed_fields: result.changedFields,
              } satisfies Row,
              position:
                result.seq === undefined
                  ? undefined
                  : readPublicPosition(writer, result.seq),
            };
          },
        );
      };
      try {
        const result = apply();
        if (!("row" in result)) return result;
        rows[index] = result.row;
        const refused = await publish(result.position);
        if (refused) return refused;
      } catch (cause) {
        const failure =
          cause instanceof Refusal
            ? itemRefusal(cause.reason, base.from_version, {
                ...(cause.witness &&
                  cause.witness.code !== "has_dependencies" && {
                    witness: cause.witness,
                  }),
                ...(cause.responseMessage && {
                  message: cause.responseMessage,
                }),
              })
            : cause;
        if (!(failure instanceof ImportRefusal)) throw cause;
        const result = withImportWriter(
          target,
          request,
          generation,
          options,
          (writer, actor) => {
            const fromVersion =
              !item || duplicate
                ? (submittedVersion ?? null)
                : submittedVersion === undefined
                  ? base.from_version
                  : submittedVersion;
            rejectImport(
              writer,
              actor,
              failure,
              {
                kind: before === null ? "TaskCreated" : "TaskEdited",
                occurred_at: clock(),
                input: raw,
                ...(before && { task_id: before.id }),
              },
              fromVersion,
            );
            return {
              row: {
                ...base,
                outcome: "rejected",
                changed_fields: [],
                error: failure.error,
              } satisfies Row,
            };
          },
        );
        if (!("row" in result)) return result;
        rows[index] = result.row;
        rejected = true;
      } finally {
        spans.deliver();
      }
    }
    if (payload.close_missing && !rejected) {
      const inScope = new Set(
        initial
          .filter((task) => closesWhenMissing(task, scope))
          .map(({ id }) => id),
      );
      // A Task that left the scope since the preview is not cancelled. Without a scope, a candidate that changed is
      // refused by its Version.
      const candidates =
        payload.close_missing_candidates?.filter(
          ({ task_id }) => scope === undefined || inScope.has(task_id),
        ) ??
        initial.flatMap((task) =>
          closesWhenMissing(task, scope) && !plan.seen.has(task.external_id)
            ? [
                {
                  external_id: task.external_id,
                  task_id: task.id,
                  from_version: task.version,
                },
              ]
            : [],
        );
      for (const candidate of candidates) {
        const spans = appendObservations(observe);
        const result = (() => {
          try {
            return withImportWriter(
              target,
              request,
              generation,
              options,
              (writer, actor) =>
                cancelMissingImport(
                  writer,
                  actor,
                  candidate,
                  plan.seen,
                  generation,
                  clock(),
                  spans,
                ),
            );
          } finally {
            spans.deliver();
          }
        })();
        if (!("row" in result)) return result;
        rows.push(result.row);
        const refused = await publish(
          "position" in result ? result.position : undefined,
        );
        if (refused) return refused;
      }
    }
    if (store.readCut(() => undefined).marker.generation !== generation)
      position = undefined;
    return importReport(clock(), dry_run, rows, position, snapshot_id);
  }

  if (!dry_run) return execute(store);
  if (!image) throw new Error("Authorized Import preview has no Store image");
  return withStorePreview(image, execute);
}

function importReport(
  generated_at: ReturnType<typeof instant>,
  dry_run: boolean,
  items: readonly Row[],
  position: PublicPosition | undefined,
  snapshot_id?: string,
) {
  const totals = { created: 0, updated: 0, unchanged: 0, rejected: 0 };
  for (const item of items) totals[item.outcome]++;
  return {
    kind: "import",
    generated_at,
    dry_run,
    items,
    totals,
    position,
    snapshot_id,
  } as const;
}
