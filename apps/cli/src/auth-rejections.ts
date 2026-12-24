import { authRejectionLimits } from "@todo/contract";
import { Effect, type Option } from "effect";
import { Command, Flag } from "effect/cli";
import { renderAuthRejections, wholeNumber } from "./auth-rejections-shape.ts";
import { type CommandHost, cliRoot } from "./command-context.ts";
import { scopedDiagnosticsOwner } from "./diagnostics-scope.ts";
import { parseDiagnosticsServerUrl } from "./diagnostics-shape.ts";
import { asCliFailure } from "./output.ts";
import { withGuide } from "./reference.ts";

/** Lists who was refused, for the Owner, without opening the database file (M9 c0fb11a1). */
export function authRejectionsCommand<R = never>(
  host: CommandHost,
  readServer: Effect.Effect<Option.Option<string>, never, R>,
) {
  return Command.make(
    "rejections",
    {
      limit: Flag.String("limit").pipe(Flag.optional),
      before: Flag.String("before").pipe(Flag.optional),
    },
    (input) =>
      Effect.gen(function* () {
        const cfg = yield* cliRoot;
        const server = yield* readServer;
        const { serverUrl, limit, before } = yield* Effect.try({
          try: () => ({
            serverUrl: parseDiagnosticsServerUrl(server),
            limit: wholeNumber(
              "--limit",
              input.limit,
              authRejectionLimits.page,
            ),
            before: wholeNumber(
              "--before",
              input.before,
              Number.MAX_SAFE_INTEGER,
            ),
          }),
          catch: asCliFailure,
        });
        const page = yield* Effect.tryPromise({
          try: () =>
            scopedDiagnosticsOwner(
              host,
              cfg,
              async (scope) => {
                const { body } = await scope.request(
                  (api) =>
                    api.diagnostics.authRejections({
                      query: {
                        ...(limit !== undefined && { limit }),
                        ...(before !== undefined && { before }),
                      },
                    }),
                  host.trace.request(),
                );
                return body;
              },
              serverUrl,
            ),
          catch: asCliFailure,
        });
        yield* host.write(renderAuthRejections(page, cfg.format));
      }),
  ).pipe(withGuide("diagnostics rejections"));
}
