import { lstatSync, writeFileSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { Schema } from "effect";
import type { CliSession } from "./cli/driver.ts";
import { type HttpSession, httpDriver } from "./http/driver.ts";
import type { ScenarioDriver } from "./scenario-runner.ts";

/** What the reference file holds. Purge must leave it untouched. */
export const referenceText = "ordinary file survives purge";
export const referenceName = "reference.txt";

export type M63PurgeRequest = {
  readonly mode: "preview" | "apply";
  readonly alias: string;
  readonly profile: string;
  readonly task: string;
  readonly version: number;
  readonly signal: AbortSignal;
  readonly recordEvidence: ((raw: Schema.Json) => void) | undefined;
};

/**
 * The session a Scenario of M6-3 runs in. Each build supplies its own Purge:
 * candidate 15 through `todo rm --force`, the rewrite through its additive POST.
 * `credentials` keeps the Tokens in memory; no Scenario or result holds one.
 */
export type M63Session = HttpSession &
  CliSession & {
    readonly m63: {
      readonly root: string;
      readonly credentials: ReadonlyMap<string, string>;
      purge(request: M63PurgeRequest): Promise<Schema.Json>;
    };
  };

const decodeFixture = Schema.decodeUnknownSync(
  Schema.Struct({ kind: Schema.Literal("m63-fixture") }),
  { onExcessProperty: "error" },
);
const decodeFiles = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("m63-files"),
    paths: Schema.NonEmptyArray(Schema.NonEmptyString),
  }),
  { onExcessProperty: "error" },
);
const decodePurge = Schema.decodeUnknownSync(
  Schema.Struct({
    kind: Schema.Literal("m63-purge"),
    mode: Schema.Literals(["preview", "apply"]),
    bearer: Schema.NonEmptyString,
    profile: Schema.NonEmptyString,
    task: Schema.NonEmptyString,
    version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  }),
  { onExcessProperty: "error" },
);
const decodeKind = Schema.decodeUnknownOption(
  Schema.Struct({ kind: Schema.String }),
);
const decodeBearer = Schema.decodeUnknownOption(
  Schema.Struct({ bearer: Schema.String }),
);

function inside(root: string, path: string) {
  const clean = normalize(path);
  return isAbsolute(path) && clean === path && clean.startsWith(`${root}/`);
}

function credential(session: M63Session, alias: string) {
  const token = session.m63.credentials.get(alias);
  if (token === undefined)
    throw new Error(`Unknown credential alias "${alias}"`);
  return token;
}

function exists(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw cause;
  }
}

/**
 * Wraps the HTTP Driver with the three things a Scenario of M6-3 needs beyond
 * HTTP, all inside the session's own root: the reference file, a file-existence
 * check and a Purge that each build performs on its own surface. It writes only
 * `reference.txt` and deletes nothing.
 */
export function m63Driver(): ScenarioDriver<M63Session> {
  return async ({ session, input, signal, recordEvidence }) => {
    const kind = decodeKind(input);
    const name = kind._tag === "Some" ? kind.value.kind : undefined;
    const { root } = session.m63;
    if (name === "m63-fixture") {
      decodeFixture(input);
      const referencePath = join(root, referenceName);
      writeFileSync(referencePath, referenceText, { flag: "wx", mode: 0o600 });
      return { fixture: { referencePath } };
    }
    if (name === "m63-files") {
      const { paths } = decodeFiles(input);
      for (const path of paths)
        if (!inside(root, path))
          throw new Error("A file check must name a path inside the session");
      return { exists: paths.map(exists) };
    }
    if (name === "m63-purge") {
      const step = decodePurge(input);
      const reply = await session.m63.purge({
        mode: step.mode,
        alias: step.bearer,
        profile: step.profile,
        task: step.task,
        version: step.version,
        signal,
        recordEvidence,
      });
      return { reply };
    }
    const bearer = decodeBearer(input);
    return httpDriver({
      session,
      signal,
      ...(recordEvidence && { recordEvidence }),
      input:
        bearer._tag === "Some"
          ? {
              ...(input as { [key: string]: Schema.Json }),
              bearer: credential(session, bearer.value.bearer),
            }
          : input,
    });
  };
}

/**
 * The CLI Driver for a Scenario whose arguments name positions from earlier
 * replies: a bound number becomes the decimal text of that number, so an
 * operation sequence can sit in an argv slot.
 */
export function m63CliDriver(
  cli: ScenarioDriver<CliSession>,
): ScenarioDriver<M63Session> {
  return (context) => {
    const input = context.input as { readonly argv?: unknown } & {
      readonly [key: string]: Schema.Json;
    };
    if (!Array.isArray(input?.argv)) return cli(context);
    return cli({
      ...context,
      input: {
        ...input,
        argv: input.argv.map((word: Schema.Json) =>
          typeof word === "number" ? String(word) : word,
        ),
      } as Schema.Json,
    });
  };
}
