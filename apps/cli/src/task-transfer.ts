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
import { type CommandHost, cliRoot } from "./command-context.ts";
import { listInput } from "./list-input.ts";
import {
  asCliFailure,
  CliFailure,
  generatedAt,
  invalidArgs,
  json,
  PrintedFailure,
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

type Kind = "move" | "copy";

/** The server tells a session by this prefix (packages/store/src/authority/resolve.ts). */
const isSession = (credential: string) => credential.startsWith("ses_");

const targetNotFound = () =>
  new CliFailure(
    3,
    "not_found",
    "target Profile not found; run todo init --profile <name>",
  );

/** One Task's outcome, in candidate 15's field order. */
export type TransferResult = {
  source_id: string;
  target_id: string | null;
  outcome: string;
  occurrence_as_plain_task: boolean;
  managed_image_count?: number;
  managed_image_bytes?: number;
  current_version?: number;
  message?: string;
  details?: Record<string, unknown>;
  removed_dependencies?: TaskWrite["removed_dependencies"];
  affected_versions?: TaskWrite["affected_versions"];
};

/** Candidate 15 encodes a row through its schema, so the keys come out in the schema's order. */
const inSchemaOrder = (row: TransferResult): TransferResult => ({
  source_id: row.source_id,
  target_id: row.target_id,
  outcome: row.outcome,
  occurrence_as_plain_task: row.occurrence_as_plain_task,
  ...(row.managed_image_count !== undefined && {
    managed_image_count: row.managed_image_count,
  }),
  ...(row.managed_image_bytes !== undefined && {
    managed_image_bytes: row.managed_image_bytes,
  }),
  ...(row.current_version !== undefined && {
    current_version: row.current_version,
  }),
  ...(row.message !== undefined && { message: row.message }),
  ...(row.details && { details: row.details }),
  ...(row.removed_dependencies && {
    removed_dependencies: row.removed_dependencies,
  }),
  ...(row.affected_versions && { affected_versions: row.affected_versions }),
});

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
) => ({
  current_version: latest.version,
  latest: taskView(latest, cut, "sparse"),
});

/** The Version a move or copy sends: the caller's `--expected-version`, else the Task's in the cut. */
export const sentVersion = (expected: number | undefined, cut: number) =>
  expected ?? cut;

const done = new Set(["moved", "copied", "dry-run"]);
const exitFor = (results: readonly TransferResult[]): 2 | 3 | 4 =>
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
) {
  const lines = results.map(
    (r) =>
      `${r.source_id}: ${r.outcome}${r.message ? `: ${r.message}` : ""}${r.target_id ? ` -> ${r.target_id}` : ""}${r.occurrence_as_plain_task ? " (Occurrence becomes a plain Task)" : ""}${r.current_version ? ` (current Version ${r.current_version})` : ""}${r.managed_image_count === undefined ? "" : ` (${r.managed_image_count} managed images, ${r.managed_image_bytes} bytes)`}${r.removed_dependencies?.map((edge) => `\n${edge.dependent_id} depended on ${edge.blocker_id}`).join("") ?? ""}`,
  );
  const exit = exitFor(results);
  return `${lines.join("\n")}\n${failed ? `error ${exit} - ${exitStatus(exit).exit_meaning}\n` : ""}`;
}

/** The batch report: candidate 15's fields, with the failure fields only when a Task failed. */
export function transferReport(
  rows: readonly TransferResult[],
  dryRun: boolean,
  conflict: { current_version: number; latest: unknown } | undefined,
  position?: Position,
) {
  const results = rows.map(inSchemaOrder);
  const failed = results.some(({ outcome }) => !done.has(outcome));
  const exit = exitFor(results);
  const rejection = results.find((result) => result.details)?.details;
  const notFound = results.some(({ outcome }) => outcome === "not-found");
  const hasConflict = results.some(({ outcome }) => outcome === "conflict");
  return {
    failed,
    exit,
    report: {
      generated_at: generatedAt(),
      dry_run: dryRun,
      results,
      ...(failed && {
        ...exitStatus(exit),
        code: hasConflict
          ? "occ_conflict"
          : notFound
            ? "not_found"
            : "invalid_args",
        message: hasConflict
          ? "A Task changed. Retry with its current Version."
          : (results.find((result) => result.message)?.message ??
            "Some Tasks could not be transferred. Check their outcomes."),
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
  if (Option.isSome(Schema.decodeUnknownOption(NotFound)(error.body))) {
    const { message, details } = notFound();
    return {
      ...base,
      occurrence_as_plain_task: false,
      outcome: "not-found",
      message,
      ...(details && { details }),
    };
  }
  if (error.status === 422) {
    const body = record(error.body);
    const details = record(body?.details);
    const message =
      typeof body?.message === "string" ? body.message : undefined;
    const reason =
      details?.external_id !== undefined
        ? "external_id_conflict"
        : "validation";
    return {
      ...base,
      outcome: reason,
      current_version: sent,
      ...(message && message !== reason && { message }),
      ...(details && { details }),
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
        const { report, failed, exit } = yield* Effect.tryPromise({
          try: () =>
            run(host, cfg, kind, to, input.ids, query, expected, input.dryRun),
          catch: asCliFailure,
        });
        yield* host.write(
          cfg.format === "json"
            ? json(report)
            : transferText(report.results, failed),
          process.stdout,
          false,
        );
        if (failed)
          return yield* Effect.fail(
            new PrintedFailure(exit, "transfer_failed", "Transfer failed."),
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
    let conflict: { current_version: number; latest: unknown } | undefined;
    let position: Position | undefined;
    for (const id of chosen) {
      const task = tasks.find((row) => row.id === id);
      const lookup = () => taskNotFound(cfg, profile, id);
      if (!task) {
        const { message, details } = lookup();
        results.push({
          source_id: id,
          target_id: null,
          outcome: "not-found",
          occurrence_as_plain_task: false,
          message,
          ...(details && { details }),
        });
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
        if (!refused) throw error;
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
    return transferReport(results, dryRun, conflict, position);
  });
}

export function taskTransfers(host: CommandHost) {
  return [transfer(host, "move"), transfer(host, "copy")] as const;
}
