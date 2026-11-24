import {
  BearerCredential,
  type CatalogQuery,
  type CatalogReply,
  type CatalogTask,
  exitStatus,
  listRequest,
  TodoApi,
} from "@todo/contract";
import {
  SearchTooBroad,
  type Task,
  type TaskId,
  type TaskPredicate,
} from "@todo/domain";
import {
  type Authority,
  type CatalogKnown,
  materializeCatalogFacts,
} from "@todo/store";
import { selectCatalog } from "@todo/sync";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { catalogSpans } from "./catalog-spans.ts";
import { accessError, missingProfile, storageFailure } from "./errors.ts";
import { filterUsage, planningClock } from "./planning-clock.ts";
import type { HttpSpans } from "./tracing.ts";

export type CatalogSerializeContext = {
  readonly rawTaskJsonById: ReadonlyMap<TaskId, string>;
  readonly tasksById: ReadonlyMap<TaskId, Task>;
};

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function serializeCatalogTask(
  task: CatalogTask,
  context: CatalogSerializeContext | undefined,
): string {
  if (context !== undefined) {
    const raw = context.rawTaskJsonById.get(task.id);
    const stored = context.tasksById.get(task.id);
    if (
      raw !== undefined &&
      stored !== undefined &&
      raw.length > 2 &&
      raw.charCodeAt(0) === 123 &&
      raw.charCodeAt(raw.length - 1) === 125 &&
      sameStringArray(stored.tags, task.tags)
    ) {
      const extra: string[] = [];
      if (task.depends_on !== undefined) {
        extra.push(`"depends_on":${JSON.stringify(task.depends_on)}`);
      }
      if (task.blocks !== undefined) {
        extra.push(`"blocks":${JSON.stringify(task.blocks)}`);
      }
      if (task.ready !== undefined) {
        extra.push(`"ready":${task.ready ? "true" : "false"}`);
      }
      if (task.blocked !== undefined) {
        extra.push(`"blocked":${task.blocked ? "true" : "false"}`);
      }
      if (task.remaining_energy !== undefined) {
        extra.push(
          `"remaining_energy":${JSON.stringify(task.remaining_energy)}`,
        );
      }
      if (task.open_blocker_count !== undefined) {
        extra.push(`"open_blocker_count":${task.open_blocker_count}`);
      }
      if (task.search_matches !== undefined) {
        extra.push(`"search_matches":${JSON.stringify(task.search_matches)}`);
      }
      if (extra.length === 0) return raw;
      return `${raw.slice(0, -1)},${extra.join(",")}}`;
    }
  }
  return JSON.stringify(task);
}

/**
 * Serializes `CatalogReply` directly without re-running full-tree Schema
 * validation on every 30 KB Task payload, splicing pre-serialized raw Task JSON
 * when `tags` order is unchanged and appending any computed CatalogTask fields.
 */
export function serializeCatalogReply(
  reply: typeof CatalogReply.Type,
  context?: CatalogSerializeContext,
): string {
  if (reply.unchanged) return JSON.stringify(reply);
  const { tasks, ...envelope } = reply;
  const head = JSON.stringify(envelope);
  if (tasks.length === 0) {
    return `${head.slice(0, -1)},"tasks":[]}`;
  }
  const serializedTasks = new Array<string>(tasks.length);
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    if (task !== undefined) {
      serializedTasks[i] = serializeCatalogTask(task, context);
    }
  }
  return `${head.slice(0, -1)},"tasks":[${serializedTasks.join(",")}]}`;
}

function knownCatalog(query: CatalogQuery) {
  const {
    known_generation: generation,
    known_seq: seq,
    known_day: day,
    known_stamp: stamp,
  } = query;
  if ([generation, seq, day, stamp].every((value) => value === undefined))
    return { ok: true, known: undefined } as const;
  if (
    generation !== undefined &&
    seq !== undefined &&
    day !== undefined &&
    stamp !== undefined
  )
    return {
      ok: true,
      known: { generation, seq, day, stamp } satisfies CatalogKnown,
    } as const;
  return {
    ok: false,
    error: filterUsage(
      "known_generation, known_seq, known_day and known_stamp go together; send all four from an earlier reply, or none.",
    ),
  } as const;
}

function catalogTaskRequest(query: CatalogQuery) {
  const request = listRequest(query);
  const predicates: TaskPredicate[] = [...(request.filter?.predicates ?? [])];
  if (query.project_id !== undefined)
    predicates.push({ kind: "ProjectId", id: query.project_id });
  if (query.tag_id !== undefined)
    predicates.push({ kind: "TagId", id: query.tag_id });
  return { ...request, filter: { kind: "And", predicates } } as const;
}

export function catalogHandler(authority: Authority, spans: HttpSpans) {
  return HttpApiBuilder.handler(
    TodoApi,
    "reads",
    "catalog",
    ({ params, query }) =>
      Effect.gen(function* () {
        const credential = yield* BearerCredential;
        const known = knownCatalog(query);
        const clock = planningClock(query);
        if (!clock.ok) return yield* Effect.fail(clock.error);
        if (!known.ok) return yield* Effect.fail(known.error);
        const { day, now } = clock;
        const options = catalogSpans(spans, "reads.catalog");
        const result = yield* Effect.try({
          try: () => {
            const read = authority.catalog(
              { credential, profile: params.profile },
              day,
              known.known,
            );
            if (read.kind !== "read") return read;
            if (read.value.kind === "outside_calendar") return read.value;
            const result = read.value.value;
            if (result.unchanged)
              return {
                kind: "catalog",
                reply: result,
                context: undefined,
              } as const;
            const { rows, ...header } = result;
            const facts = options.measure("task_materialization", () =>
              materializeCatalogFacts(rows),
            );
            const selected = options.measure("domain", () =>
              selectCatalog(
                facts,
                {
                  view: query.view ?? "all",
                  tasks: query.tasks ?? "all",
                  day: header.day,
                  request: catalogTaskRequest(query),
                },
                options,
              ),
            );
            return {
              kind: "catalog",
              reply: {
                ...header,
                now,
                ...selected,
              } satisfies typeof CatalogReply.Type,
              context: {
                rawTaskJsonById: rows.rawTaskJsonById,
                tasksById: rows.tasksById,
              } satisfies CatalogSerializeContext,
            } as const;
          },
          catch: (error) =>
            error instanceof SearchTooBroad
              ? {
                  ...exitStatus(2),
                  generated_at: new Date().toISOString(),
                  code: "search_too_broad" as const,
                  message: error.message,
                }
              : storageFailure(),
        });
        if (result.kind === "auth_refused")
          return yield* Effect.fail(accessError(result));
        if (result.kind === "outside_calendar")
          return yield* Effect.fail(
            filterUsage(
              "The planning day in this time zone must be between 0000-01-01 and 9999-12-31.",
            ),
          );
        if (result.kind !== "catalog")
          return yield* Effect.fail(missingProfile());
        return result;
      }).pipe(
        spans.encodeJson(({ reply, context }) =>
          serializeCatalogReply(reply, context),
        ),
      ),
  );
}
