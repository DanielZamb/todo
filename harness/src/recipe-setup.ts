import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { type AuditSession, auditStep, isAuditKind } from "./audit-steps.ts";
import type { CliSession } from "./cli/driver.ts";
import { type HttpSession, httpDriver } from "./http/driver.ts";
import type { Recipe } from "./position-recipes.ts";
import type { ScenarioDriver } from "./scenario-runner.ts";

/**
 * The session a recipe Scenario runs in: the build's own session, the credentials the Scenario's `bearer` labels name, and the
 * fields the oracle rules decode (`bulkWriter`, `bulkReader`, `storeUserVersion`, `attachmentWriter`, `database`). The Tokens
 * stay in memory; no Scenario or result holds one.
 */
export type RecipeSession = HttpSession &
  CliSession & {
    readonly recipe: {
      readonly credentials: ReadonlyMap<string, string>;
    };
    readonly [field: string]: unknown;
  };

export type RecipeProvision = {
  readonly role: "candidate" | "rewrite";
  readonly recipe: Recipe;
  readonly passphrase: string;
  readonly signal: AbortSignal;
};
export type RecipeWhere = {
  /** Candidate 15's scratch HOME, whose CLI reads its credentials from there. */
  readonly home?: string;
  /** The build's database. */
  readonly database: string;
};

/** The credential Profile the candidate's CLI stores the Owner Session under. */
export const ownerCredentialProfile = "recipe-owner";

const credentialField = Schema.decodeUnknownSync(
  Schema.Struct({ credential: Schema.NonEmptyString }),
);
const storedSession = Schema.decodeUnknownSync(
  Schema.Struct({ token: Schema.NonEmptyString }),
);
const json = Schema.decodeUnknownSync(Schema.Json);
const publicEntry = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.String,
    kind: Schema.String,
    name: Schema.String,
    scope: Schema.String,
    profile: Schema.NullOr(Schema.String),
  }),
);

async function call(
  session: HttpSession,
  method: "GET" | "POST",
  path: string,
  signal: AbortSignal,
  options: { readonly token?: string; readonly body?: Schema.Json } = {},
) {
  const response = await session.request(path, {
    method,
    signal,
    headers: {
      ...(options.body !== undefined && {
        "content-type": "application/json",
      }),
      ...(options.token !== undefined && {
        authorization: `Bearer ${options.token}`,
      }),
    },
    ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  if (response.status !== 200)
    throw new Error(
      `Recipe setup ${method} ${path} returned ${response.status}`,
    );
  return json(JSON.parse(text));
}

/**
 * Candidate 15 logs in through its CLI, as its Owner does: that Session holds the credential and writes no operation. A Session made
 * over HTTP would move every later operation position by one on that build (the same reason as `provisionM63`).
 */
async function candidateOwner(
  session: CliSession,
  profile: string,
  passphrase: string,
  home: string | undefined,
  signal: AbortSignal,
) {
  if (!home) throw new Error("Candidate setup needs its scratch HOME");
  const login = await session.cliBytes(
    [
      "login",
      "--profile",
      profile,
      "--credential-profile",
      ownerCredentialProfile,
      "--password-stdin",
      "--format",
      "json",
    ],
    { stdin: `${passphrase}\n`, signal },
  );
  if (login.exitCode !== 0)
    throw new Error(`Candidate login exited ${login.exitCode}`);
  return storedSession(
    JSON.parse(
      readFileSync(
        join(home, ".todo-cli", `session_${ownerCredentialProfile}.json`),
        "utf8",
      ),
    ),
  ).token;
}

/** The store's `PRAGMA user_version`, read from the build's own database without writing. */
export function readUserVersion(database: string) {
  const handle = new Database(database, { readonly: true });
  try {
    const row = handle.query("PRAGMA user_version").get() as {
      user_version: number;
    } | null;
    if (row === null) throw new Error("No user_version");
    return row.user_version;
  } finally {
    handle.close();
  }
}

/**
 * Issues the recipe's Tokens in order on either build, so both allocate the same operation positions, and returns the session the
 * Scenario runs in. The Profile is already initialised: candidate 15 by the runner's `init`, the rewrite by its session.
 */
export async function provisionRecipe(
  session: HttpSession & CliSession,
  { role, recipe, passphrase, signal }: RecipeProvision,
  { home, database }: RecipeWhere,
): Promise<RecipeSession> {
  const owner =
    role === "candidate"
      ? await candidateOwner(session, recipe.profile, passphrase, home, signal)
      : credentialField(
          await call(session, "POST", "/auth/sessions", signal, {
            body: { passphrase },
          }),
        ).credential;
  const credentials = new Map<string, string>();
  if (recipe.owner !== undefined) credentials.set(recipe.owner, owner);
  for (const token of recipe.tokens) {
    const issued = await call(session, "POST", "/auth/tokens", signal, {
      token: owner,
      body: { name: token.name, profile: token.profile, scope: token.scope },
    });
    credentials.set(token.label, credentialField(issued).credential);
  }
  const listing = async (name: string) => {
    const all = await call(session, "GET", "/auth/tokens", signal, {
      token: owner,
    });
    const found = (Array.isArray(all) ? all : [])
      .map((entry) => publicEntry(entry))
      .find((entry) => entry.name === name);
    if (found === undefined)
      throw new Error(`The public Token list has no "${name}"`);
    return found;
  };
  const named = (label: string) => {
    const token = recipe.tokens.find((each) => each.label === label);
    if (token === undefined)
      throw new Error(`Recipe ${recipe.scenario} has no "${label}" Token`);
    return token.name;
  };
  const fields: { [field: string]: unknown } = {};
  if (recipe.session === "bulk") {
    fields.bulkWriter = await listing(named("writer"));
    fields.bulkReader = await listing(named("reader"));
    fields.storeUserVersion = readUserVersion(database);
  } else if (recipe.session === "attachments") {
    fields.attachmentWriter = await listing(named("writer"));
    fields.database = database;
  }
  return { ...session, recipe: { credentials }, ...fields };
}

/**
 * A step's input with its `bearer` label replaced by the credential the recipe issued for it. A label the recipe does not name
 * stays as the Scenario wrote it: `invalid-credential` is meant to be refused.
 */
export function resolveBearer(
  input: unknown,
  credentials: ReadonlyMap<string, string>,
): unknown {
  const bearer = (input as { bearer?: unknown } | null)?.bearer;
  const token =
    typeof bearer === "string" ? credentials.get(bearer) : undefined;
  return token === undefined ? input : { ...(input as object), bearer: token };
}

/**
 * The HTTP Driver, with each step's `bearer` label resolved by `resolveBearer`, and the audit step kinds (`auth-window`) answered by
 * `auditStep`: a Scenario that repeats a refused request under one credential opens one so that no minute turns inside the arm.
 */
export function recipeDriver(
  clock: AuditSession = {},
): ScenarioDriver<RecipeSession> {
  return (context) => {
    const kind = (context.input as { kind?: unknown } | null)?.kind;
    if (isAuditKind(kind))
      return auditStep(
        context.session,
        context.input,
        context.signal,
        context.recordEvidence,
        clock,
      );
    return httpDriver({
      ...context,
      input: resolveBearer(
        context.input,
        context.session.recipe.credentials,
      ) as never,
    });
  };
}
