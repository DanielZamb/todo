import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Schema } from "effect";
import { type CliBytes, type CliSession, cliDriver } from "./cli/driver.ts";
import {
  localDay,
  type M56Planning,
  ranInPlanningDay,
} from "./m56-planning.ts";
import { slashed } from "./paths.ts";
import type { ScenarioDriver } from "./scenario-runner.ts";

type Json = Schema.Json;

/** What the caller supplies for one run: the derived Planning day and the working directory. */
export type M56Session = CliSession & {
  readonly m56: {
    readonly planning: M56Planning;
    /** The directory the CLI runs in. The vault and every output file live inside it. */
    readonly root: string;
    readonly now?: () => Date;
  };
};

/** The private files a step may read or write, each at a fixed place under the root. */
export const m56Files = {
  defaultNote: "vault/Todo/CLI Tasks.md",
  existingNote: "vault/Plan.md",
  jiraOutput: "export.md",
  jsonOutput: "export.json",
  refusedDestination: "private-note.md",
} as const;
export type M56FileRole = keyof typeof m56Files;
const roles = Object.keys(m56Files) as M56FileRole[];

const Metadata = Schema.Struct({
  files: Schema.optionalKey(Schema.Array(Schema.Literals(roles))),
  seed: Schema.optionalKey(Schema.String),
  emit: Schema.optionalKey(
    Schema.Array(Schema.Literals(["planning", "fixture", "exportScope"])),
  ),
});
const Input = Schema.Struct({
  argv: Schema.Array(Schema.String),
  stdin: Schema.optionalKey(Schema.String),
  output: Schema.Literals(["json", "bytes"]),
  m56: Schema.optionalKey(Metadata),
});
export type M56Input = typeof Input.Type;
const decodeInput = Schema.decodeUnknownSync(Input, {
  onExcessProperty: "error",
});

const instant =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/u;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function isInstant(value: unknown): value is string {
  if (typeof value !== "string" || !instant.test(value)) return false;
  const time = Date.parse(value);
  return (
    Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === value.slice(0, 10)
  );
}

function encode(bytes: Buffer): CliBytes {
  try {
    return { encoding: "utf8", data: utf8.decode(bytes) };
  } catch {
    return { encoding: "base64", data: bytes.toString("base64") };
  }
}

/** Splits a note around its one `Last synced:` stamp. */
export function noteParts(text: string) {
  const found = [...text.matchAll(/^Last synced: ([^\r\n]*)$/gmu)];
  const [only] = found;
  if (found.length !== 1 || !only || only.index === undefined) return undefined;
  const stampStart = only.index + "Last synced: ".length;
  const stamp = only[1] ?? "";
  return {
    prefix: text.slice(0, stampStart),
    lastSynced: stamp,
    suffix: text.slice(stampStart + stamp.length),
  };
}

function fixturePath(root: string, role: M56FileRole) {
  const place = m56Files[role];
  const path = resolve(root, place);
  if (slashed(relative(root, path)) !== place)
    throw new Error(`M5-6 file ${role} escaped its private directory`);
  return path;
}

/** Runs one CLI step and reports it with its files, Planning day and process interval. */
export function m56CliDriver(): ScenarioDriver<M56Session> {
  const base = cliDriver();
  return async ({ session, input, signal, recordEvidence }) => {
    const { argv, stdin, output, m56: metadata = {} } = decodeInput(input);
    const { planning, root, now = () => new Date() } = session.m56;
    const files = [...new Set(metadata.files ?? [])];
    const emit = new Set(metadata.emit ?? []);
    if (emit.has("fixture"))
      mkdirSync(join(root, "vault"), { recursive: true, mode: 0o700 });
    if (metadata.seed !== undefined) {
      if (!files.includes("existingNote"))
        throw new Error("M5-6 seed needs the existingNote file role");
      const seeded = fixturePath(root, "existingNote");
      mkdirSync(dirname(seeded), { recursive: true, mode: 0o700 });
      writeFileSync(seeded, metadata.seed, { mode: 0o600, flag: "wx" });
    }
    const read = (role: M56FileRole) => {
      const path = fixturePath(root, role);
      return existsSync(path) ? readFileSync(path) : null;
    };
    const before = new Map(files.map((role) => [role, read(role)]));

    let ran: { startedAt: Date; endedAt: Date; stdout: Buffer } | undefined;
    const tapped: CliSession = {
      async cliBytes(args, options) {
        const startedAt = now();
        const result = await session.cliBytes(args, options);
        ran = { startedAt, endedAt: now(), stdout: result.stdoutBytes };
        return result;
      },
    };
    const result = await base({
      session: tapped,
      input: {
        argv,
        output,
        ...(stdin !== undefined && { stdin }),
      },
      signal,
      ...(recordEvidence && { recordEvidence }),
    });
    if (!ran) throw new Error("M5-6 step did not run its CLI process");
    const { startedAt, endedAt, stdout } = ran;
    if (!ranInPlanningDay(planning, startedAt, endedAt))
      throw new Error(
        `The CLI process ran outside Planning day ${planning.today} in ${planning.zone}`,
      );
    const observation = result as Record<string, Json>;
    const envelope = (observation.output as { value?: { generated_at?: Json } })
      ?.value;
    const generatedAt = envelope?.generated_at;
    if (
      generatedAt !== undefined &&
      (!isInstant(generatedAt) ||
        Date.parse(generatedAt) < startedAt.getTime() ||
        Date.parse(generatedAt) > endedAt.getTime())
    )
      throw new Error("The CLI receipt clock is outside its process interval");

    const receipts: Record<string, Json> = {};
    const raw: Record<string, Json> = {};
    for (const role of files) {
      const first = before.get(role) ?? null;
      const last = read(role);
      raw[role] = {
        before: first === null ? null : encode(first),
        after: last === null ? null : encode(last),
      };
      receipts[role] = {
        before: first === null ? null : describeBefore(role, first),
        after:
          last === null
            ? null
            : describeAfter(role, last, {
                startedAt,
                endedAt,
                generatedAt,
                stdout,
              }),
      };
    }

    const extra: Record<string, Json> = {
      m56: {
        day: localDay(startedAt, planning.zone),
        ...(files.length > 0 && { files: receipts }),
        ...(emit.has("exportScope") && {
          exportScope: `id:${taskId(observation)}`,
        }),
      },
    };
    if (emit.has("planning"))
      extra.planning = {
        before: planning.before,
        today: planning.today,
        weekEnd: planning.weekEnd,
        afterWeek: planning.afterWeek,
        honoluluInput: planning.honoluluInput,
        honoluluStored: planning.honoluluStored,
        honoluluStoredMs: planning.honoluluStoredMs,
      };
    if (emit.has("fixture")) {
      const canonical = realpathSync(root);
      extra.fixture = {
        root: canonical,
        refusedDestination: join(canonical, m56Files.refusedDestination),
      };
    }
    recordEvidence?.({
      kind: "m56-step",
      zone: planning.zone,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      files: raw,
    });
    return { ...observation, ...extra };
  };
}

function taskId(observation: Record<string, Json>) {
  const value = (observation.output as { value?: { task?: { id?: Json } } })
    ?.value?.task?.id;
  if (typeof value !== "string" || value.length === 0)
    throw new Error("The M5-6 step needs the Task id of its own receipt");
  return value;
}

function describeBefore(role: M56FileRole, bytes: Buffer): Json {
  const parts =
    role === "defaultNote" || role === "existingNote"
      ? noteParts(bytes.toString("utf8"))
      : undefined;
  return parts ? { parts } : { bytes: encode(bytes) };
}

function describeAfter(
  role: M56FileRole,
  bytes: Buffer,
  run: {
    startedAt: Date;
    endedAt: Date;
    generatedAt: Json | undefined;
    stdout: Buffer;
  },
): Json {
  if (role === "jsonOutput") {
    if (Buffer.compare(bytes, run.stdout) !== 0)
      throw new Error("The JSON export file differs from its own stdout");
    return { equalsStdout: true };
  }
  if (role !== "defaultNote" && role !== "existingNote")
    return { bytes: encode(bytes) };
  const parts = noteParts(bytes.toString("utf8"));
  if (!parts) throw new Error(`Note ${role} needs one Last synced stamp`);
  const stamp = Date.parse(parts.lastSynced);
  if (
    !isInstant(parts.lastSynced) ||
    stamp < run.startedAt.getTime() ||
    stamp > run.endedAt.getTime() ||
    (typeof run.generatedAt === "string" && stamp > Date.parse(run.generatedAt))
  )
    throw new Error(`Note ${role} stamp is outside its process interval`);
  return { parts };
}
