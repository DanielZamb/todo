import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Schema } from "effect";
import type { CliSession } from "./cli/driver.ts";
import type { HttpSession } from "./http/driver.ts";
import type { M63PurgeRequest, M63Session } from "./m63-driver.ts";
import type { ServerRestart } from "./server-restart.ts";
import type { SseSession } from "./sse/driver.ts";

type Role = "candidate" | "rewrite";
export type M63Provision = {
  readonly role: Role;
  /** The Profile the session already holds (the first `init`). */
  readonly profile: string;
  /** The second Profile this setup creates. */
  readonly destination: string;
  readonly passphrase: string;
  readonly signal: AbortSignal;
  readonly report?: (event: object) => void;
  /**
   * Further Tokens, after the four, for a Scenario whose matrix needs a caller the
   * M6-3 Scenarios do not. Each is one more operation, so a Scenario that names none
   * keeps every position it had.
   */
  readonly extraTokens?: readonly (typeof extraAliases)[number][];
};
/** The scratch root, and for candidate 15 the HOME its CLI reads credentials from. */
type Where = {
  readonly root: string;
  readonly home?: string;
  /**
   * The build's database: the rewrite's CLI reads credentials from
   * `<database>.credentials`, and both builds keep Snapshots in
   * `<the database's folder>/snapshots`. Without it, that folder is taken to be
   * `<root>/snapshots` (candidate 15's database is `<root>/todo.db`).
   */
  readonly database?: string;
};

const aliases = ["writer", "reader", "other", "unscoped"] as const;
/** Opt-in Tokens: an unscoped Token that may only read. */
export const extraAliases = ["unscoped-read"] as const;
/** The Scenarios that opt in, and to what. Every other Scenario gets the four. */
export const scenarioExtraTokens: ReadonlyMap<
  string,
  readonly (typeof extraAliases)[number][]
> = new Map([
  ["http-m65-lookup", ["unscoped-read"]],
  ["http-m65-delete-rules", ["unscoped-read"]],
]);
const credentialField = Schema.decodeUnknownSync(
  Schema.Struct({ credential: Schema.NonEmptyString }),
);
const reply = Schema.decodeUnknownSync(Schema.Json);

async function postJson(
  session: HttpSession,
  path: string,
  body: Schema.Json,
  signal: AbortSignal,
  token?: string,
) {
  const response = await session.request(path, {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      ...(token !== undefined && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status !== 200)
    throw new Error(`M6-3 setup POST ${path} returned ${response.status}`);
  return reply(JSON.parse(text));
}

function scopeFor(
  alias: (typeof aliases)[number] | (typeof extraAliases)[number],
  profile: string,
  other: string,
) {
  switch (alias) {
    case "writer":
      return { profile, scope: "read-write" };
    case "reader":
      return { profile, scope: "read-only" };
    case "other":
      return { profile: other, scope: "read-write" };
    case "unscoped":
      return { profile: null, scope: "read-write" };
    case "unscoped-read":
      return { profile: null, scope: "read-only" };
  }
}

/**
 * Creates the second Profile, the Owner Session and the four Tokens (writer,
 * reader, other and unscoped), in this order, on either build. Both builds then
 * allocate the same operation positions, so the Scenario can name them. The
 * Tokens stay in memory, except that candidate 15's CLI reads its credentials
 * from files under its own scratch HOME.
 */
export async function provisionM63(
  session: SseSession & CliSession & ServerRestart,
  { role, profile, destination, passphrase, signal, extraTokens }: M63Provision,
  { root, home, database }: Where,
): Promise<M63Session> {
  const init = await session.cliBytes(
    ["init", "--profile", destination, "--format", "json"],
    { signal },
  );
  if (init.exitCode !== 0)
    throw new Error(
      `Second Profile init exited ${init.exitCode}: ${init.stderrBytes.toString()}`,
    );
  // Candidate 15 logs in through its CLI, as its Owner does. That Session holds
  // the credential and creates no operation. A Session made over HTTP would
  // move every later operation position by one on that build.
  const directory = home && join(home, ".todo-cli");
  const owner = await (role === "candidate"
    ? candidateOwner(session, { profile, passphrase, signal }, directory)
    : postJson(session, "/auth/sessions", { passphrase }, signal).then(
        (made) => credentialField(made).credential,
      ));
  const credentials = new Map<string, string>([["owner", owner]]);
  const issuing = [...aliases, ...(extraTokens ?? [])];
  for (const alias of issuing) {
    const issued = await postJson(
      session,
      "/auth/tokens",
      { name: `m63-${alias}`, ...scopeFor(alias, profile, destination) },
      signal,
      owner,
    );
    credentials.set(alias, credentialField(issued).credential);
  }
  if (role === "candidate" && directory)
    for (const alias of issuing)
      writeFileSync(
        join(directory, `session_m63-${alias}.json`),
        JSON.stringify({ token: credentials.get(alias) }),
        { flag: "wx", mode: 0o600 },
      );
  if (role === "rewrite" && database)
    writeRewriteCredentials(database, credentials);
  const purge = (request: M63PurgeRequest) =>
    role === "candidate"
      ? candidatePurge(session, request)
      : rewritePurge(session, credentials, request);
  // Keep the live endpoint getters when the server changes.
  return Object.assign(session, {
    m63: {
      root,
      snapshots: join(database ? dirname(database) : root, "snapshots"),
      credentials,
      purge,
    },
  });
}

/**
 * The rewrite's CLI keeps a credential as one private file, named by the hash of
 * its credential Profile, beside the database. Every alias gets one, named
 * `m63-<alias>`, so a Scenario's CLI steps select it with --credential-profile.
 */
function writeRewriteCredentials(
  database: string,
  credentials: ReadonlyMap<string, string>,
) {
  const directory = `${database}.credentials`;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  for (const [alias, token] of credentials)
    writeFileSync(
      join(
        directory,
        `session-${createHash("sha256").update(`m63-${alias}`).digest("hex")}`,
      ),
      token,
      { flag: "wx", mode: 0o600 },
    );
}

const storedSession = Schema.decodeUnknownSync(
  Schema.Struct({ token: Schema.NonEmptyString }),
);

async function candidateOwner(
  session: CliSession,
  {
    profile,
    passphrase,
    signal,
  }: { profile: string; passphrase: string; signal: AbortSignal },
  directory: string | undefined,
) {
  if (!directory) throw new Error("Candidate setup needs its scratch HOME");
  const login = await session.cliBytes(
    [
      "login",
      "--profile",
      profile,
      "--credential-profile",
      "m63-owner",
      "--password-stdin",
      "--format",
      "json",
    ],
    { stdin: `${passphrase}\n`, signal },
  );
  if (login.exitCode !== 0)
    throw new Error(`Candidate login exited ${login.exitCode}`);
  return storedSession(
    JSON.parse(readFileSync(join(directory, "session_m63-owner.json"), "utf8")),
  ).token;
}

const stripPosition = ({
  operation_position: _position,
  ...rest
}: {
  [key: string]: Schema.Json;
}) => rest;
const asRecord = (value: Schema.Json) => {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Purge reply is not an object");
  return value as { [key: string]: Schema.Json };
};

/** `todo rm --force` is the candidate's only Purge, and it runs against the session database. */
async function candidatePurge(
  session: CliSession,
  {
    mode,
    alias,
    profile,
    task,
    version,
    signal,
    recordEvidence,
  }: M63PurgeRequest,
) {
  const result = await session.cliBytes(
    [
      "rm",
      task,
      "--force",
      ...(mode === "preview" ? ["--dry-run"] : []),
      "--profile",
      profile,
      "--credential-profile",
      `m63-${alias}`,
      "--expected-version",
      String(version),
      "--direct",
      "--format",
      "json",
    ],
    { signal },
  );
  recordEvidence?.({
    via: "cli",
    exitCode: result.exitCode,
    stdout: result.stdoutBytes.toString("utf8"),
  });
  if (result.exitCode !== 0)
    throw new Error(`Candidate rm --force exited ${result.exitCode}`);
  return stripPosition(
    asRecord(reply(JSON.parse(result.stdoutBytes.toString("utf8")))),
  );
}

/** The rewrite's additive POST, with the Version the caller read from History. */
async function rewritePurge(
  session: HttpSession,
  credentials: ReadonlyMap<string, string>,
  {
    mode,
    alias,
    profile,
    task,
    version,
    signal,
    recordEvidence,
  }: M63PurgeRequest,
) {
  const token = credentials.get(alias);
  if (token === undefined)
    throw new Error(`Unknown credential alias "${alias}"`);
  const response = await session.request(
    `/profiles/${encodeURIComponent(profile)}/tasks/${encodeURIComponent(task)}/purge`,
    {
      method: "POST",
      signal,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from_version: version,
        ...(mode === "preview" && { dry_run: true }),
      }),
    },
  );
  const text = await response.text();
  recordEvidence?.({ via: "http", status: response.status, body: text });
  if (response.status !== 200)
    throw new Error(`Rewrite Purge returned ${response.status}`);
  return stripPosition(asRecord(reply(JSON.parse(text))));
}
