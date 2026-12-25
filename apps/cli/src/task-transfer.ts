import { HttpRefusal } from "@todo/client-core";
import {
  exitStatus,
  NotFound,
  Task,
  TaskConflict,
  type TaskWrite,
} from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import { selectionFromConfig } from "./auth-recovery.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { type ConflictDetails, RowDetails } from "./error-shape.ts";
import { listInput } from "./list-input.ts";
import {
  asCliFailure,
  CliFailure,
  type Format,
  generatedAt,
  invalidArgs,
  PrintedFailure,
  printJson,
} from "./output.ts";
import { withGuide } from "./reference.ts";
import { optionalString } from "./task-input.ts";
import { queryTasksIn } from "./task-list-read.ts";
import { taskView } from "./task-output.ts";
import {
  scopedTask,
  type TaskSettings,
  taskCut,
  taskNotFound,
} from "./task-scope.ts";
import { TransferPrint, type TransferRow } from "./transfer-schema.ts";

type Kind = "move" | "copy";

/** The server tells a session by this prefix (packages/store/src/authority/resolve.ts). */
const isSession = (credential: string) => credential.startsWith("ses_");

const targetNotFound = () =>
  new CliFailure(
    3,
    "not_found",
    "target Profile not found; run todo init --profile <name>",
  );

/** One Task's outcome: candidate 15's row, which the print writes in its order and cuts to its keys. */
export type TransferResult = typeof TransferRow.Type;

/** The `details` of a row: what the refusal named, if candidate 15's union has it; any other record is not printed. */
const rowDetails = (details: unknown) =>
  details === undefined
    ? undefined
    : Option.getOrUndefined(Schema.decodeUnknownOption(RowDetails)(details));

type Position = { readonly generation: string; readonly seq: number };

/** The later of two committed positions: a batch reports the highest it committed. */
export const higherPosition = (
  held: Position | undefined,
  committed: Position | undefined,
) => (committed && (!held || committed.seq > held.seq) ? committed : held);

/** The `details` of a refused batch: the first Task that changed, as candidate 15's store read it (no empty attachments list). */
export const conflictDetails = (
  latest: Parameters<typeof taskView>[0] & { readonly version: number },
  cut: Parameters<typeof taskView>[1],
): typeof ConflictDetails.Type => ({
  current_version: latest.version,
  latest: taskView(latest, cut, "sparse"),
});

/** The Version a move or copy sends: the caller's `--expected-version`, else the Task's in the cut. */
export const sentVersion = (expected: number | undefined, cut: number) =>
  expected ?? cut;

const done = new Set(["moved", "copied", "dry-run"]);
const exitFor = (results: readonly TransferResult[]): 1 | 2 | 3 | 4 =>
  results.some(({ outcome }) => outcome === "conflict")
    ? 4
    : results.some(({ outcome }) => outcome === "not-found")
      ? 3
      : 2;

/**
 * candidate 15's Markdown: one line per Task, then, for a failed batch, the
 * exit line. The lines of removed Dependencies follow their Task's line.
 */
export function transferText(
  results: readonly TransferResult[],
  failed: boolean,
  exit = exitFor(results),
) {
  const lines = results.map(
    (r) =>
      `${r.source_id}: ${r.outcome}${r.message ? `: ${r.message}` : ""}${r.target_id ? ` -> ${r.target_id}` : ""}${r.occurrence_as_plain_task ? " (Occurrence becomes a plain Task)" : ""}${r.current_version ? ` (current Version ${r.current_version})` : ""}${r.managed_image_count === undefined ? "" : ` (${r.managed_image_count} managed images, ${r.managed_image_bytes} bytes)`}${r.removed_dependencies?.map((edge) => `\n${edge.dependent_id} depended on ${edge.blocker_id}`).join("") ?? ""}`,
  );
  return `${lines.join("\n")}\n${failed ? `error ${exit} - ${exitStatus(exit).exit_meaning}\n` : ""}`;
}

/** What `move` and `copy` write: the report through candidate 15's schema, or its lines. */
export const renderTransfer = (
  report: ReturnType<typeof transferReport>["report"],
  failed: boolean,
  format: Format,
) =>
  format === "json"
    ? printJson(TransferPrint, report)
    : transferText(
        report.results,
        failed,
        "exit_code" in report ? report.exit_code : undefined,
      );

/** The batch report: candidate 15's fields, with the failure fields only when a Task failed. */
export function transferReport(
  rows: readonly TransferResult[],
  dryRun: boolean,
  conflict: typeof ConflictDetails.Type | undefined,
  position?: Position,
  /** What ended the batch before every Task had its turn. */
  stopped?: CliFailure,
) {
  const results = rows;
  const failed = results.some(({ outcome }) => !done.has(outcome));
  const exit = stopped?.exitCode || exitFor(results);
  const rejection = results.find((result) => result.details)?.details;
  const notFound = results.some(({ outcome }) => outcome === "not-found");
  const hasConflict = results.some(({ outcome }) => outcome === "conflict");
  return {
    failed,
    exit,
    stopped,
    report: {
      generated_at: generatedAt(),
      dry_run: dryRun,
      results,
      ...(failed && {
        ...exitStatus(exit),
        code:
          stopped?.code ??
          (hasConflict
            ? "occ_conflict"
            : notFound
              ? "not_found"
              : "invalid_args"),
        message:
          stopped?.message ??
          (hasConflict
            ? "A Task changed. Retry with its current Version."
            : (results.find((result) => result.message)?.message ??
              "Some Tasks could not be transferred. Check their outcomes.")),
        ...(conflict
          ? { details: conflict }
          : rejection
            ? { details: rejection }
            : {}),
      }),
      // Candidate 15 stamps the highest position the command committed, last.
      ...(position && { operation_position: position }),
    },
  };
}

const record = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** A Task the Profile does not hold, for the server's 404 and for an id the query did not list. */
export function missingResult(
  id: string,
  notFound: () => CliFailure,
): TransferResult {
  const { message, details } = notFound();
  const named = rowDetails(details);
  return {
    source_id: id,
    target_id: null,
    outcome: "not-found",
    occurrence_as_plain_task: false,
    message,
    ...(named && { details: named }),
  };
}

/** A refused move or copy of one Task, as candidate 15 reports it. */
export function refusedResult(
  error: HttpRefusal,
  id: string,
  occurrence: boolean,
  notFound: () => CliFailure,
  /** The Version the command sent as `from_version`; the 422 body carries no Task. */
  sent: number,
): TransferResult | undefined {
  const base = {
    source_id: id,
    target_id: null,
    occurrence_as_plain_task: occurrence,
  };
  const stale = Schema.decodeUnknownOption(TaskConflict)(error.body);
  if (Option.isSome(stale))
    return {
      ...base,
      outcome: "conflict",
      current_version: stale.value.latest.version,
    };
  if (error.status === 409)
    return { ...base, outcome: "conflict" } satisfies TransferResult;
  if (Option.isSome(Schema.decodeUnknownOption(NotFound)(error.body)))
    return missingResult(id, notFound);
  if (error.status === 422) {
    const body = record(error.body);
    const details = record(body?.details);
    const message =
      typeof body?.message === "string" ? body.message : undefined;
    const reason =
      details?.external_id !== undefined
        ? "external_id_conflict"
        : "validation";
    const named = rowDetails(details);
    return {
      ...base,
      outcome: reason,
      current_version: sent,
      ...(message && message !== reason && { message }),
      ...(named && { details: named }),
    };
  }
  return undefined;
}

/** One Task the server accepted: moved or copied, or, for a dry run, what it would do. */
export function transferredRow(
  kind: Kind,
  dryRun: boolean,
  source: string,
  occurrence: boolean,
  result: Pick<
    TaskWrite,
    | "id"
    | "managed_image_count"
    | "managed_image_bytes"
    | "removed_dependencies"
    | "affected_versions"
  >,
): TransferResult {
  return {
    source_id: source,
    // A previewed Copy makes no Task, so it has no id to report, as in candidate 15.
    target_id: dryRun && kind === "copy" ? null : result.id,
    outcome: dryRun ? "dry-run" : kind === "move" ? "moved" : "copied",
    occurrence_as_plain_task: occurrence,
    ...(dryRun &&
      kind === "copy" && {
        managed_image_count: result.managed_image_count,
        managed_image_bytes: result.managed_image_bytes,
      }),
    ...(result.removed_dependencies && {
      removed_dependencies: result.removed_dependencies,
    }),
    ...(result.affected_versions && {
      affected_versions: result.affected_versions,
    }),
  };
}

/** The rows of a batch that ended early: the Task whose request failed, and the ones that had no turn. */
export function stoppedRows(
  ids: readonly string[],
  failure: Pick<CliFailure, "code" | "message">,
  answered: boolean,
): TransferResult[] {
  const failed = answered
    ? "refused"
    : failure.code === "write_outcome_unknown"
      ? "unknown"
      : "not-sent";
  return ids.map((source_id, index) => ({
    source_id,
    target_id: null,
    outcome: index === 0 ? failed : "not-sent",
    occurrence_as_plain_task: false,
    ...(index === 0 && { message: failure.message }),
  }));
}

const decodeStatus = Schema.is(Task.fields.status);

/**
 * Candidate 15's checks of a move or copy's own arguments, in its order, made
 * before any request: the Version, the destination, the selection and the status.
 */
export function transferProblem(input: {
  readonly expected: number | undefined;
  readonly to: string;
  readonly ids: readonly string[];
  /** `--status`, `--project`, `--tag` and `--priority`, empty when absent. */
  readonly selectors: readonly [string, string, string, string];
  /** Any of `--today`, `--overdue` and `--inbox`. */
  readonly flags: boolean;
}) {
  const { expected, to, ids, selectors, flags } = input;
  if (
    expected !== undefined &&
    !(Number.isSafeInteger(expected) && expected > 0)
  )
    return invalidArgs("--expected-version must be a positive Version");
  if (!to) return invalidArgs("--to <profile> is required");
  if (ids.length === 0 && !selectors.some(Boolean) && !flags)
    return invalidArgs(
      "provide Task ids or a filter such as --project, --tag or --status",
    );
  const [status] = selectors;
  if (status && !decodeStatus(status))
    return invalidArgs("--status must be open, done, cancelled or snoozed");
  return undefined;
}

function transfer(host: CommandHost, kind: Kind) {
  return Command.make(
    kind,
    {
      ids: Argument.String("task-id").pipe(Argument.variadic()),
      to: optionalString("to"),
      status: optionalString("status"),
      project: optionalString("project"),
      tag: optionalString("tag"),
      priority: optionalString("priority"),
      today: booleanFlag("today"),
      overdue: booleanFlag("overdue"),
      inbox: booleanFlag("inbox"),
      dryRun: booleanFlag("dry-run"),
      expected: Flag.Int("expected-version").pipe(Flag.optional),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const expected = Option.getOrUndefined(input.expected);
        const to = Option.getOrUndefined(input.to) ?? "";
        const selectors = [
          input.status,
          input.project,
          input.tag,
          input.priority,
        ].map((value) => Option.getOrUndefined(value) ?? "");
        const problem = transferProblem({
          expected,
          to,
          ids: input.ids,
          selectors: [
            selectors[0] ?? "",
            selectors[1] ?? "",
            selectors[2] ?? "",
            selectors[3] ?? "",
          ],
          flags: input.today || input.overdue || input.inbox,
        });
        if (problem) return yield* Effect.fail(problem);
        const query = yield* Effect.try({
          try: () =>
            listInput({
              ready: false,
              blocked: false,
              order: Option.none(),
              status: input.status,
              project: input.project,
              tag: selectors[2] ? [selectors[2]] : [],
              priority: input.priority,
              today: input.today,
              overdue: input.overdue,
              inbox: input.inbox,
              due: Option.none(),
              scheduled: Option.none(),
              attachment: Option.none(),
              text: Option.none(),
              filter: Option.none(),
              prefix: Option.none(),
              energy: Option.none(),
              estimate: Option.none(),
            }).query,
          catch: asCliFailure,
        });
        const { report, failed, exit, stopped } = yield* Effect.tryPromise({
          try: () =>
            run(host, cfg, kind, to, input.ids, query, expected, input.dryRun),
          catch: asCliFailure,
        });
        yield* host.write(
          renderTransfer(report, failed, cfg.format),
          process.stdout,
          false,
        );
        if (failed)
          return yield* Effect.fail(
            new PrintedFailure(
              exit,
              stopped?.code === "write_outcome_unknown"
                ? stopped.code
                : "transfer_failed",
              "Transfer failed.",
            ),
          );
      }),
  ).pipe(withGuide(kind));
}

async function run(
  host: CommandHost,
  cfg: TaskSettings,
  kind: Kind,
  to: string,
  ids: readonly string[],
  query: Parameters<typeof queryTasksIn>[2],
  expected: number | undefined,
  dryRun: boolean,
) {
  return scopedTask(host, cfg, async (bound) => {
    const { client, credential, profile } = bound;
    // The Task query is the command's first request on the Profile it names. A credential that cannot
    // reach that Profile is refused there, by the server, before the destination is looked at.
    const { tasks } = await queryTasksIn(host, bound, query);
    // The Task query opened its own Profile sync, which ends the scope that was
    // bound before it. The rest goes through a fresh scope, as taskScope makes one.
    const scope = client.setScope({ credential, profile: profile.id });
    const profiles = await scope.request(
      (api) => api.reads.profiles({ query: {} }),
      host.trace.request(),
    );
    const listed =
      profiles.find(({ id }) => id === to) ??
      profiles.find(({ name }) => name === to);
    const chosen =
      ids.length > 0 ? [...new Set(ids)] : tasks.map(({ id }) => id);
    // A session sees every Profile there is, so for one the list is the whole answer about a
    // destination: nothing is refused that the server would allow, and nothing is written, as in
    // candidate 15. A Token may be scoped, so its list proves nothing about a Profile it does not
    // list: the real move or copy is sent and the server decides. With no Task to send, there is no
    // operation to refuse, and the list answers.
    if (
      !listed &&
      (isSession(credential) ||
        !chosen.some((id) => tasks.some((row) => row.id === id)))
    )
      throw targetNotFound();
    const destination = listed ?? {
      id: Task.fields.profile_id.make(to),
      name: to,
    };
    if (kind === "move" && destination.id === profile.id)
      throw invalidArgs("--to must name another Profile");
    const results: TransferResult[] = [];
    let conflict: typeof ConflictDetails.Type | undefined;
    let position: Position | undefined;
    let stopped: CliFailure | undefined;
    for (const [turn, id] of chosen.entries()) {
      const task = tasks.find((row) => row.id === id);
      const lookup = () => taskNotFound(cfg, profile, id);
      if (!task) {
        results.push(missingResult(id, lookup));
        continue;
      }
      const occurrence =
        task.occurrence !== null && task.occurrence !== undefined;
      const from_version = Task.fields.version.make(
        sentVersion(expected, task.version),
      );
      try {
        const result = await scope.request((api, scoped) => {
          const params = { profile: scoped, task: Task.fields.id.make(id) };
          const payload = {
            from_version,
            destination_profile: Task.fields.profile_id.make(destination.id),
            ...(dryRun && { dry_run: true }),
          };
          return kind === "move"
            ? api.tasks.move({ params, payload })
            : api.tasks.copy({ params, payload });
        }, host.trace.request());
        position = higherPosition(position, result.operation_position);
        results.push(transferredRow(kind, dryRun, id, occurrence, result));
      } catch (error) {
        // The server's answer for a destination the Token cannot reach, or that is not there, ends the
        // command. Any 403 counts: candidate 15 looks at the destination before the write scope, so a
        // read-only Token naming a destination it cannot see is told about the destination.
        if (
          !listed &&
          error instanceof HttpRefusal &&
          (error.status === 403 || error.status === 422)
        )
          throw targetNotFound();
        const refused =
          error instanceof HttpRefusal
            ? refusedResult(error, id, occurrence, lookup, from_version)
            : undefined;
        if (!refused) {
          // One Task has no other to report. Of several, those before this one are done and must not be sent again.
          if (chosen.length === 1) throw error;
          stopped = asCliFailure(error, selectionFromConfig(cfg));
          results.push(
            ...stoppedRows(
              chosen.slice(turn),
              stopped,
              error instanceof HttpRefusal,
            ),
          );
          break;
        }
        results.push(refused);
        const latest =
          error instanceof HttpRefusal
            ? Option.getOrUndefined(
                Schema.decodeUnknownOption(TaskConflict)(error.body),
              )?.latest
            : undefined;
        if (latest && !conflict)
          conflict = conflictDetails(latest, await taskCut(host, scope));
      }
    }
    return transferReport(results, dryRun, conflict, position, stopped);
  });
}

export function taskTransfers(host: CommandHost) {
  return [transfer(host, "move"), transfer(host, "copy")] as const;
}
