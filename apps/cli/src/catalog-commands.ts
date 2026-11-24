import { HttpRefusal } from "@todo/client-core";
import { FilterUsageError, QueryRejected } from "@todo/contract";
import { Effect, Option, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { booleanFlag } from "./argv.ts";
import {
  type CatalogInput,
  type CatalogValueFlag,
  catalogValueFlags,
  machineTimeZone,
  parseCatalogQuery,
  renderCatalog,
} from "./catalog-shape.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { asCliFailure, invalidArgs } from "./output.ts";
import { withGuide } from "./reference.ts";
import { scopedTask } from "./task-scope.ts";

function catalogFailure(error: unknown): never {
  if (error instanceof HttpRefusal && error.status === 400) {
    const usage = Schema.decodeUnknownOption(FilterUsageError)(error.body);
    if (Option.isSome(usage)) throw invalidArgs(usage.value.message);
    const rejected = Schema.decodeUnknownOption(QueryRejected)(error.body);
    if (Option.isSome(rejected)) throw invalidArgs(rejected.value.message);
  }
  throw error;
}

const catalogOptions = {
  ...(Object.fromEntries(
    catalogValueFlags.map((name) => [
      name,
      Flag.String(name).pipe(Flag.optional),
    ]),
  ) as Record<CatalogValueFlag, Flag.Flag<Option.Option<string>>>),
  ready: booleanFlag("ready"),
  blocked: booleanFlag("blocked"),
};

/** `todo catalog`: agent primitive for the Profile Catalog read (CONTEXT.md: Catalog, ADR-0006/0009). */
export function catalogCommand(
  host: CommandHost,
  defaultZone: () => string = machineTimeZone,
) {
  return Command.make("catalog", catalogOptions, (input: CatalogInput) =>
    Effect.gen(function* () {
      const cfg = yield* cliRoot;
      const query = yield* Effect.try({
        try: () => parseCatalogQuery(input),
        catch: asCliFailure,
      });
      const reply = yield* Effect.tryPromise({
        try: () =>
          scopedTask(host, cfg, ({ scope }) =>
            scope
              .request(
                (api, profile) =>
                  api.reads.catalog({
                    params: { profile },
                    query: {
                      ...query,
                      time_zone: query.time_zone ?? defaultZone(),
                    },
                  }),
                host.trace.request(),
              )
              .catch(catalogFailure),
          ),
        catch: asCliFailure,
      });
      yield* host.write(renderCatalog(reply, cfg.format));
    }),
  ).pipe(withGuide("catalog"));
}
