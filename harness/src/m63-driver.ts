import { lstatSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { auditStep, isAuditKind } from "./audit-steps.ts";
import type { CliSession } from "./cli/driver.ts";
import { httpDriver } from "./http/driver.ts";
import { isLookupKind, lookupStep } from "./lookup-steps.ts";
import { isInside } from "./paths.ts";
import type { ScenarioDriver } from "./scenario-runner.ts";
import type { ServerRestart } from "./server-restart.ts";
import { isSnapshotKind, snapshotStep } from "./snapshot-steps.ts";
import { type SseSession, sseDriver } from "./sse/driver.ts";

// The Drivers cache the served contract and named streams by session identity.
// A replacement server starts with a fresh document and no open streams.
const transports = new WeakMap<M63Session, SseSession>();
function transport(session: M63Session) {
  const cached = transports.get(session);
  if (cached) return cached;
  const current = { request: session.request, openSse: session.openSse };
  transports.set(session, current);
  return current;
}

/**
 * The SSE driver of an M6-3 session. An `open` step names its credential by alias, as every other step
 * does, and the Token stays in memory; a `read` or a `close` passes through. The session must be able to
 * open a stream (`openSse`), which both builds' sessions are.
 */
export function m63SseDriver(): ScenarioDriver<M63Session> {
  const inner = sseDriver();
  return (context) => {
    const session = transport(context.session);
    const input = context.input as { kind?: unknown; bearer?: unknown } | null;
    if (input?.kind === "open" && typeof input.bearer === "string") {
      const token = context.session.m63.credentials.get(input.bearer);
      if (token === undefined)
        throw new Error(`Unknown credential alias "${input.bearer}"`);
      return inner({
        ...context,
        session,
        input: { ...input, bearer: token } as never,
      });
    }
    return inner({ ...context, session });
  };
}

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
export type M63Session = ServerRestart &
  SseSession &
  CliSession & {
    readonly m63: {
      readonly root: string;
      /** The session's own Snapshot folder, `<database folder>/snapshots` on either build. */
      readonly snapshots: string;
      readonly credentials: ReadonlyMap<string, string>;
      purge(request: M63PurgeRequest): Promise<Schema.Json>;
    };
  };

const decodeFixture = Schema.decodeUnknownSync(
  Schema.Struct({ kind: Schema.Literal("m63-fixture") }),
  { onExcessProperty: "error" },
);
const decodeRestart = Schema.decodeUnknownSync(
  Schema.Struct({ kind: Schema.Literal("m63-restart") }),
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
 * Wraps the HTTP Driver with the operations a Scenario of M6-3 needs beyond
 * HTTP, all inside the session's own root: the reference file, a file-existence
 * check, a server restart and a Purge that each build performs on its own surface. It writes only
 * `reference.txt` and deletes nothing. The two Snapshot step kinds
 * (`snapshot-files`, `snapshot-manifest`) run through it too: the first reads,
 * the second edits one manifest of the session's own Snapshot folder and puts it
 * back (see snapshot-steps.ts).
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
    if (name === "m63-restart") {
      decodeRestart(input);
      signal.throwIfAborted();
      const ports = await session.restartServer();
      transports.delete(session);
      recordEvidence?.({ kind: name, ...ports });
      return { restarted: true };
    }
    if (name === "m63-files") {
      const { paths } = decodeFiles(input);
      for (const path of paths)
        if (!isInside(root, path))
          throw new Error("A file check must name a path inside the session");
      return { exists: paths.map(exists) };
    }
    if (isSnapshotKind(name)) return snapshotStep(session.m63.snapshots, input);
    if (isAuditKind(name))
      return auditStep(session, input, signal, recordEvidence);
    if (isLookupKind(name))
      return lookupStep(
        {
          session,
          credentials: session.m63.credentials,
          signal,
          recordEvidence,
        },
        input,
      );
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
      session: transport(session),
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

const decodeStamp = Schema.decodeUnknownOption(
  Schema.Struct({ stamp: Schema.Literal("updated_at") }),
  { onExcessProperty: "error" },
);
const decodeMask = Schema.decodeUnknownOption(
  Schema.Struct({ snapshot: Schema.String.check(Schema.isUUID()) }),
  { onExcessProperty: "error" },
);
export const snapshotToken = "<snapshot>";
const stampLine = /^- updated_at: ([^\r\n]*)$/gmu;
const stampToken = "<updated_at>";
const isInstant = Schema.is(
  Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u),
  ),
);

/**
 * A Markdown Task a write has just stamped: the text is returned with the one
 * `updated_at` line holding a fixed token, and the instant beside it as
 * `m63.stamp`. The Driver proves the instant lies inside the process's own
 * interval, which is the only fact the Scenario can state about a clock the
 * server read; the stamp is then free of the build's own value. The same
 * arrangement as M5-6's `Last synced` stamp.
 */
function stampedText(
  observed: { readonly [key: string]: Schema.Json },
  startedAt: Date,
  endedAt: Date,
) {
  const output = observed.output as {
    readonly [key: string]: Schema.Json;
  } | null;
  const stdout = output?.stdout as {
    readonly encoding?: Schema.Json;
    readonly data?: Schema.Json;
  } | null;
  if (
    output?.kind !== "bytes" ||
    stdout?.encoding !== "utf8" ||
    typeof stdout.data !== "string"
  )
    throw new Error("A stamped step needs UTF-8 text output");
  const found = [...stdout.data.matchAll(stampLine)];
  const [only] = found;
  if (found.length !== 1 || !only || only.index === undefined)
    throw new Error("A stamped step needs one updated_at line");
  const instant = only[1] ?? "";
  const at = Date.parse(instant);
  if (!isInstant(instant) || at < startedAt.getTime() || at > endedAt.getTime())
    throw new Error("The updated_at stamp is outside its process interval");
  const start = only.index + "- updated_at: ".length;
  return {
    ...observed,
    output: {
      ...output,
      stdout: {
        ...stdout,
        data: `${stdout.data.slice(0, start)}${stampToken}${stdout.data.slice(start + instant.length)}`,
      },
    },
    m63: { stamp: instant },
  } as Schema.Json;
}

/**
 * A refusal's message with the one Snapshot id it names replaced by a token. The
 * step names that id itself (`m63.snapshot`, bound to an earlier reply), so the
 * message can only carry the token when it names that Snapshot. A message that
 * does not name it is returned as it is.
 */
function maskedMessage(
  observed: { readonly [key: string]: Schema.Json },
  snapshot: string,
) {
  const output = observed.output as {
    readonly [key: string]: Schema.Json;
  } | null;
  const value = output?.value as { readonly [key: string]: Schema.Json } | null;
  if (output?.kind !== "json" || typeof value?.message !== "string")
    throw new Error("A masked step needs a JSON refusal with a message");
  return {
    ...observed,
    output: {
      ...output,
      value: {
        ...value,
        message: value.message.replaceAll(snapshot, snapshotToken),
      },
    },
  } as Schema.Json;
}

/**
 * The CLI Driver for a Scenario whose arguments name positions from earlier
 * replies: a bound number becomes the decimal text of that number, so an
 * operation sequence can sit in an argv slot. A step marked `m63.stamp` has
 * its `updated_at` stamp split off and checked against the process interval. A
 * step carrying `m63.snapshot` has that Snapshot id replaced in the refusal's
 * message by a token.
 */
export function m63CliDriver(
  cli: ScenarioDriver<CliSession>,
  now: () => Date = () => new Date(),
): ScenarioDriver<M63Session> {
  return async (context) => {
    const input = context.input as { readonly argv?: unknown } & {
      readonly [key: string]: Schema.Json;
    };
    if (!Array.isArray(input?.argv)) return cli(context);
    const { m63, ...rest } = input;
    const stamped = decodeStamp(m63)._tag === "Some";
    const mask = decodeMask(m63);
    if (m63 !== undefined && !stamped && mask._tag === "None")
      throw new Error(
        "A CLI step's m63 metadata may only name a stamp or a Snapshot",
      );
    const startedAt = now();
    const observed = await cli({
      ...context,
      input: {
        ...rest,
        argv: input.argv.map((word: Schema.Json) =>
          typeof word === "number" ? String(word) : word,
        ),
      } as Schema.Json,
    });
    if (mask._tag === "Some")
      return maskedMessage(
        observed as { readonly [key: string]: Schema.Json },
        mask.value.snapshot,
      );
    return stamped
      ? stampedText(
          observed as { readonly [key: string]: Schema.Json },
          startedAt,
          now(),
        )
      : observed;
  };
}
