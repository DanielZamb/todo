import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import {
  auditClean,
  auditFacts,
  type Capability,
  candidate15Pin,
  type Fact,
  loadInventory,
} from "./inventory.ts";
import {
  cliTaskPaths,
  decodeJson,
  flagFacts,
  flagId,
  helpFlags,
  httpTaskPaths,
  object,
  operations,
  serverCliFacts,
  slug,
  versionId,
} from "./source-facts.ts";

const helpFixture = "apps/cli/test/fixtures/cli-flag-contract.json";
const openapi = "packages/api/openapi.json";
const cli = "apps/cli/src/";
const domain = "packages/domain/src/";
type Read = (file: string) => string;

function pinnedReader(repo: string): Read {
  const git = (args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      timeout: 5_000,
      maxBuffer: 16 * 1024 * 1024,
    });
  if (
    git(["rev-parse", "--verify", `${candidate15Pin}^{commit}`]).trim() !==
    candidate15Pin
  )
    throw new Error("Candidate 15 commit mismatch");
  const cached = new Map<string, string>();
  return (path) => {
    const existing = cached.get(path);
    if (existing !== undefined) return existing;
    const body = git(["show", `${candidate15Pin}:${path}`]);
    cached.set(path, body);
    return body;
  };
}

type Json = Schema.Json;
const operationFacts = (doc: Json): Fact[] =>
  operations(doc).map(({ id, name, route }) => ({
    id,
    value: `${name} ${route}`,
  }));

function streamFacts(doc: Json, eventsSource: string): Fact[] {
  const stream = operations(doc).find(({ name }) => name === "changes.stream");
  const content = object(
    object(object(stream?.responses["200"]).content)["text/event-stream"],
  );
  const failure = Schema.decodeUnknownSync(Schema.String)(
    object(content["x-effect-stream"]).failureEvent,
  );
  const variants = Schema.decodeUnknownSync(Schema.Array(Schema.Json))(
    object(content.schema).anyOf,
  );
  const frames = variants.flatMap((variant) =>
    Schema.decodeUnknownSync(Schema.Array(Schema.String))(
      object(object(object(variant).properties).event).enum,
    ),
  );
  const internal = new Set([
    "AuthAttemptRejected",
    "DatabaseRestored",
    "ProfileDeletionRejected",
    "TaskAttemptRejected",
    "TaskPurged",
  ]);
  return [
    ...frames.map((name) => ({ id: `sse.frame.${name}`, value: name })),
    { id: "sse.frame.effect-stream-failure", value: failure },
    ...Array.from(
      eventsSource.matchAll(/kind: Schema\.Literal\("([A-Z][A-Za-z]+)"\)/g),
      ([, kind]) => String(kind),
    )
      .filter((kind) => !internal.has(kind))
      .map((kind) => ({ id: `sse.event.${kind.toLowerCase()}`, value: kind })),
  ];
}

function errorFacts(read: Read): Fact[] {
  const values = new Map<string, number>();
  for (const file of [
    ...[
      "attachments",
      "catalog",
      "credential-profile",
      "database-selection",
      "diagnostic-recordings",
      "diagnostics",
      "import",
      "input",
      "main",
      "profile-selection",
      "server-connection",
    ].map((name) => `${cli}${name}.ts`),
    `${domain}commands.ts`,
  ]) {
    for (const match of read(file).matchAll(
      /new CommandError\(\s*([1-4]),\s*"([a-z_]+)"/g,
    ))
      values.set(String(match[2]), Number(match[1]));
  }
  for (const [, code] of read(`${domain}store/snapshots.ts`).matchAll(
    /new SnapshotError\(\s*"([a-z_]+)"/g,
  ))
    values.set(String(code), code === "not_found" ? 3 : 2);
  for (const [, code] of read(`${domain}dependencies.ts`).matchAll(
    /code: Schema\.Literal\("([a-z_]+)"\)/g,
  ))
    values.set(String(code), 2);

  // These codes cross the CLI boundary through nonliteral mappings. Check
  // each anchor before including it. History reasons alone do not qualify.
  const computed = [
    [`${domain}commands.ts`, "update_failed", 2],
    [`${domain}task-search.ts`, "search_too_broad", 2],
    [`${cli}main.ts`, "server_required", 1],
    [`${cli}main.ts`, "server_command_unsupported", 1],
    [`${cli}server-connection.ts`, "write_outcome_unknown", 1],
    [`${cli}server-connection.ts`, "server_unverified", 1],
    [`${domain}dependency-commands.ts`, "forbidden", 3],
    [`${domain}dependency-commands.ts`, "runtime", 1],
    [`${domain}store/store.ts`, "last_profile", 2],
    [`${domain}store/store.ts`, "profile_not_empty", 2],
    [`${domain}import-tasks.ts`, "task_deleted", 2],
    [`${domain}import-tasks.ts`, "title_required", 2],
    [`${domain}import-tasks.ts`, "invalid_attachment", 2],
    [`${domain}store/store.ts`, "external_id_conflict", 2],
    [`${domain}store/store.ts`, "validation", 2],
    [`${domain}store/store.ts`, "profile_mismatch", 2],
    [`${domain}commands.ts`, "task_purged", 2],
    [`${domain}store/store.ts`, "invalid_revert", 2],
  ] as const;
  for (const [path, code, exit] of computed) {
    if (!read(path).includes(JSON.stringify(code)))
      throw new Error(`Missing source code ${code} in ${path}`);
    values.set(code, exit);
  }
  return [...values].map(([code, exit]) => ({
    id: `cli.error.${code}`,
    value: `${code} | exit ${exit}`,
  }));
}

function expectedFacts(read: Read, doc: Json, schemas?: Json): Fact[] {
  return [
    ...operationFacts(doc),
    ...flagFacts(decodeJson(read(helpFixture))),
    ...serverCliFacts(read("apps/server/src/main.ts")),
    ...streamFacts(doc, read(`${domain}events.ts`)),
    ...errorFacts(read),
    ...httpTaskPaths(doc)
      .filter(({ name }) => name !== "local.runCommand")
      .map(({ name, status, path, value }) => ({
        id: versionId("http", name, status, path),
        value,
      })),
    ...(schemas === undefined
      ? []
      : cliTaskPaths(schemas).map(({ name, path, value }) => ({
          id: versionId("cli", name, "", path),
          value,
        }))),
  ];
}

function actualFacts(
  rows: readonly Capability[],
  checkCliSchemas: boolean,
): Fact[] {
  const sections = [
    "http.operation.",
    "cli.command.",
    "cli.flag.",
    "cli.server.",
    "cli.error.",
    "sse.event.",
    "sse.frame.",
    "http.task-version.",
    ...(checkCliSchemas ? ["cli.task-version."] : []),
  ];
  return rows
    .filter(({ id }) => sections.some((prefix) => id.startsWith(prefix)))
    .filter(
      ({ id }) =>
        ![
          "cli.task-version.attach.task",
          "cli.task-version.detach.task",
          "cli.task-version.label-attachment.task",
        ].includes(id),
    )
    .map(({ id, candidate }) => ({
      id,
      value: id.startsWith("cli.error.")
        ? (candidate.split(";", 1)[0] ?? "")
        : (candidate.split(" | ", 1)[0] ?? ""),
    }));
}

const readJson = (file: string) => decodeJson(readFileSync(file, "utf8"));
const hash = (value: Json) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

function compiledDiscovery(read: Read, logs: string, doc: Json) {
  const discovery = object(readJson(join(logs, "discovery.json")));
  if (discovery.kind !== "passed")
    throw new Error("Discovery Scenario did not pass");
  const steps = Schema.decodeUnknownSync(Schema.Array(Schema.Json))(
    discovery.steps,
  );
  const step = steps.find((step) => object(step).id === "served-openapi");
  const served = object(object(step).observed).body;
  const documentMatchesPin = isDeepStrictEqual(served, doc);
  const omitsSelf =
    object(object(object(served).paths)["/openapi.json"]).get === undefined;
  const records = Schema.decodeUnknownSync(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        text: Schema.String,
      }),
    ),
  )(readJson(join(logs, "help.json")));
  const fixture = decodeJson(read(helpFixture));
  const commands = object(object(fixture).commands);
  // The harness specifically refuses any reset-passphrase invocation. That
  // help row stays source-only, even though reset-passphrase is advertised.
  const expected = flagFacts(fixture).filter(
    ({ id }) =>
      id !== "cli.command.reset-passphrase" &&
      !id.startsWith("cli.flag.reset-passphrase."),
  );
  const actual = records.flatMap(({ name, text }) => [
    { id: `cli.command.${slug(name)}`, value: name },
    ...helpFlags(text).map((flag) => ({
      id: flagId(name, flag),
      value: `${name} ${flag}`,
    })),
  ]);
  const help = auditFacts(expected, actual);
  const changedHelp = records
    .filter(({ name, text }) => {
      const compact = text
        .split("\n")
        .map((line) => line.trim().replace(/\s+/g, " "))
        .filter(Boolean)
        .join("\n");
      return hash(compact) !== object(commands[name]).help_sha256;
    })
    .map(({ name }) => name)
    .sort();
  const rawSchemas = readJson(join(logs, "schemas.json"));
  const schemas = Object.fromEntries(
    Object.entries(object(rawSchemas)).map(([name, schema]) => [
      name,
      Object.fromEntries(
        Object.entries(object(schema)).filter(
          ([key]) => key !== "generated_at",
        ),
      ),
    ]),
  );
  const { error, help: helpSchema, ...published } = schemas;
  const expectedSchemas = Object.keys(commands)
    .filter((name) => name !== "todo")
    .map((name) => ({
      id: name,
      value: String(object(commands[name]).schema_sha256),
    }));
  const schemaHashes = auditFacts(
    expectedSchemas,
    Object.entries(published).map(([id, schema]) => ({
      id,
      value: hash(schema),
    })),
  );
  const supportingSchemasMatch =
    error !== undefined &&
    helpSchema !== undefined &&
    hash({ help: helpSchema, error }) ===
      object(fixture).supporting_schemas_sha256;
  const servedOperations = auditFacts(
    operationFacts(doc),
    operationFacts(served ?? null),
  );
  if (
    !auditClean(help) ||
    !auditClean(schemaHashes) ||
    !auditClean(servedOperations) ||
    !documentMatchesPin ||
    !omitsSelf ||
    changedHelp.length ||
    !supportingSchemasMatch
  )
    process.exitCode = 1;
  return {
    help,
    changedHelp,
    schemaHashes,
    supportingSchemasMatch,
    servedOperations,
    documentMatchesPin,
    omitsSelf,
    rawSchemas,
  };
}

if (import.meta.main) {
  const [repo, logs, ...extra] = process.argv.slice(2);
  if (!repo || extra.length)
    throw new Error(
      "Usage: source-audit.ts <candidate-15-git-repo> [discovery-log-directory]",
    );
  const read = pinnedReader(repo);
  const rows = loadInventory();
  const doc = decodeJson(read(openapi));
  const compiled = logs ? compiledDiscovery(read, logs, doc) : undefined;
  const audit = auditFacts(
    expectedFacts(read, doc, compiled?.rawSchemas),
    actualFacts(rows, Boolean(compiled)),
  );
  const identity = auditFacts(
    [],
    rows.map(({ id }) => ({ id, value: "" })),
  );
  const badAnchors = rows.flatMap(({ id, source }) => {
    const [path, line] = source.split(":");
    return path && read(path).split("\n")[Number(line) - 1]?.trim()
      ? []
      : [{ id, source }];
  });
  const { rawSchemas: _rawSchemas, ...discovery } = compiled ?? {};
  console.log(
    JSON.stringify(
      {
        pin: candidate15Pin,
        audit,
        duplicateIds: identity.duplicates.actual,
        badAnchors,
        discovery,
      },
      null,
      2,
    ),
  );
  if (
    !auditClean(audit) ||
    identity.duplicates.actual.length ||
    badAnchors.length
  )
    process.exitCode = 1;
}
