import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { type Recipe, recipes } from "../src/position-recipes.ts";
import {
  provisionRecipe,
  readUserVersion,
  resolveBearer,
} from "../src/recipe-setup.ts";
import { withScratch } from "../src/scratch.ts";

const scenarioOf = (id: string) =>
  JSON.parse(
    readFileSync(new URL(`../scenarios/${id}.json`, import.meta.url), "utf8"),
  ) as {
    parity?: string;
    steps: {
      id: string;
      input: {
        bearer?: string;
        path?: string;
        segments?: string[];
        kind?: string;
        method?: string;
      };
      expect: { path: string; value?: unknown }[];
    }[];
  };

/** The Scenarios whose setup is Tokens alone. The two that need seeded data have no recipe. */
const ids = [
  "http-m53-quick-add",
  "http-m54-series-occurrences",
  "http-m61-attachments",
  "http-m62-batch-edit",
  "http-m62-import",
  "m7-9-missing-targets",
  "m7-9-refused-delete",
];
/** Profiles a Scenario names on purpose without ever creating them, and a bearer it sends as written to be refused. */
const absent: Record<string, string[]> = {
  "http-m53-quick-add": ["foreign"],
  "http-m61-attachments": ["m61-absent"],
  "http-m62-batch-edit": ["never-present"],
  "http-m62-import": ["never-present"],
};
const literalBearers: Record<string, string[]> = {
  "http-m61-attachments": ["invalid-credential"],
};

it("has a recipe for each Scenario whose setup is Tokens alone, as literals", () => {
  expect([...recipes.keys()].sort()).toEqual(ids);
  const flat = [...recipes.values()].map((recipe) => ({
    scenario: recipe.scenario,
    profile: recipe.profile,
    owner: recipe.owner,
    tokens: recipe.tokens.map(({ label, name, scope, profile }) => [
      label,
      name,
      scope,
      profile,
    ]),
    session: recipe.session,
    firstWrite: recipe.firstWrite,
  }));
  expect(flat).toEqual([
    {
      scenario: "http-m62-batch-edit",
      profile: "default",
      owner: "owner",
      tokens: [
        ["writer", "batch-read-write", "read-write", "default"],
        ["reader", "batch-read-only", "read-only", "default"],
      ],
      session: "bulk",
      firstWrite: 5,
    },
    {
      scenario: "http-m62-import",
      profile: "default",
      owner: "owner",
      tokens: [
        ["writer", "import-read-write", "read-write", "default"],
        ["reader", "import-read-only", "read-only", "default"],
      ],
      session: "bulk",
      firstWrite: 5,
    },
    {
      scenario: "http-m61-attachments",
      profile: "m61",
      owner: "owner",
      tokens: [
        ["writer", "writer", "read-write", "m61"],
        ["reader", "reader", "read-only", "m61"],
      ],
      session: "attachments",
      firstWrite: 5,
    },
    {
      scenario: "http-m54-series-occurrences",
      profile: "m54-series",
      owner: undefined,
      tokens: [
        ["m54-series-writer", "m54-series-writer", "read-write", "m54-series"],
      ],
      session: "none",
      firstWrite: undefined,
    },
    {
      scenario: "m7-9-missing-targets",
      profile: "missing-target",
      owner: "m79-owner",
      tokens: [
        ["m79-task-writer", "m79-task-writer", "read-write", "missing-target"],
      ],
      session: "none",
      firstWrite: undefined,
    },
    {
      scenario: "m7-9-refused-delete",
      profile: "refused-delete",
      owner: "m79-owner",
      tokens: [
        [
          "m79-delete-writer",
          "m79-delete-writer",
          "read-write",
          "refused-delete",
        ],
      ],
      session: "none",
      firstWrite: undefined,
    },
    {
      scenario: "http-m53-quick-add",
      profile: "default",
      owner: undefined,
      tokens: [["m53-reader", "m53-reader", "read-only", "default"]],
      session: "none",
      firstWrite: undefined,
    },
  ]);
});

it("covers every bearer label and Profile of its Scenario, and nothing the Scenario never uses", () => {
  for (const id of ids) {
    const recipe = recipes.get(id) as Recipe;
    const steps = scenarioOf(id).steps;
    const labels = new Set(
      steps.flatMap(({ input }) =>
        input.bearer === undefined ? [] : [input.bearer],
      ),
    );
    const known = new Set([
      ...(recipe.owner === undefined ? [] : [recipe.owner]),
      ...recipe.tokens.map(({ label }) => label),
      ...(literalBearers[id] ?? []),
    ]);
    expect([id, [...labels].filter((label) => !known.has(label))]).toEqual([
      id,
      [],
    ]);
    // Every Token and the Owner is used by some step, so no setup operation is spent on a credential the Scenario never presents.
    expect([id, [...known].filter((label) => !labels.has(label))]).toEqual([
      id,
      [],
    ]);
    const profiles = new Set(
      steps.flatMap(({ input }) => {
        if (
          input.segments?.[0] === "profiles" &&
          input.segments[1] !== undefined
        ) {
          return [input.segments[1]];
        }
        const match = input.path?.match(/^\/profiles\/([^/]+)/u);
        return match?.[1] !== undefined ? [match[1]] : [];
      }),
    );
    expect([id, [...profiles].sort()]).toEqual([
      id,
      [recipe.profile, ...(absent[id] ?? [])].sort(),
    ]);
    for (const token of recipe.tokens)
      expect(token.profile).toBe(recipe.profile);
  }
});

it("pins the first write: the setup's operations are the Scenario's first literal position, less one", () => {
  for (const id of ids) {
    const recipe = recipes.get(id) as Recipe;
    const first = scenarioOf(id)
      .steps.flatMap(({ expect: expectations }) =>
        expectations.filter(
          ({ path, value }) =>
            path === "/body/operation_position/seq" &&
            typeof value === "number",
        ),
      )
      .at(0)?.value;
    expect([id, first]).toEqual([id, recipe.firstWrite]);
    // Init makes two operations (positions 1 and 2) and each Token one: the first write follows them.
    if (recipe.firstWrite !== undefined)
      expect(2 + recipe.tokens.length + 1).toBe(recipe.firstWrite);
  }
});

it("takes each Token's name, scope and Profile from the Scenario's own listing steps where it has them", () => {
  for (const id of ["m7-9-missing-targets", "m7-9-refused-delete"]) {
    const recipe = recipes.get(id) as Recipe;
    const listing = scenarioOf(id).steps.find(
      ({ input }) => input.segments?.[0] === "auth",
    );
    const at = (path: string) =>
      listing?.expect.find((entry) => entry.path === path)?.value;
    const token = recipe.tokens[0];
    expect([
      at("/body/0/name"),
      at("/body/0/scope"),
      at("/body/0/profile"),
    ]).toEqual([token?.name, token?.scope, token?.profile]);
  }
});

/**
 * The authorization refusals of a Scenario, keyed by what the build dedupes on inside one UTC minute: the credential, the Profile,
 * the kind of request and the refusal. Candidate 15 and the rewrite each write one row per key per minute, so a key that repeats
 * inside a run can write one more row on the build whose run crosses a minute, and every position after it moves.
 */
function refusalKeys(id: string) {
  const keys = new Map<string, number[]>();
  scenarioOf(id).steps.forEach(({ input, expect: expectations }, at) => {
    const value = (path: string) =>
      expectations.find((entry) => entry.path === path)?.value;
    const status = value("/status");
    if (status !== 401 && status !== 403) return;
    const profile =
      input.segments?.[0] === "profiles" ? input.segments[1] : undefined;
    const key = [
      input.bearer,
      profile,
      input.method === "GET" ? "read" : "mutate",
      status,
      value("/body/message"),
    ].join("|");
    keys.set(key, [...(keys.get(key) ?? []), at]);
  });
  return keys;
}

it("needs no auth-window: the Scenarios that repeat a refusal key state the outcome, so a minute that rolls over moves no verdict", () => {
  // `at-window` and `im-window` (P1 21b3086e) opened the arm early in a UTC minute, because a key that repeats inside a run writes one more row on the build whose run crosses a
  // minute, and every position after it moves. The Scenarios carry `"parity": "outcome"` now (P1 79f92716, D2): positions are compared by order and the number of rows is a build's own, so
  // the extra row is a gap and a record, never a failure.
  const repeating: Record<string, number> = {};
  for (const id of ids) {
    const document = scenarioOf(id);
    expect(
      document.parity ?? (id === "http-m53-quick-add" ? "exact" : undefined),
      id,
    ).toBe(id === "http-m53-quick-add" ? "exact" : "outcome");
    expect(
      document.steps.filter(({ input }) => input.kind === "auth-window"),
      id,
    ).toEqual([]);
    const repeats = [...refusalKeys(id).values()]
      .filter((at) => at.length > 1)
      .map((at) => at[0] as number);
    if (repeats.length > 0) repeating[id] = Math.min(...repeats);
  }
  // Which Scenarios still repeat a refusal key, and from which step (the window used to sit one step before it).
  expect(repeating).toEqual({
    "http-m62-import": 6,
    "http-m61-attachments": 48,
  });
});

type Call = { method: string; path: string; token?: string; body?: unknown };
function fakeSession(calls: Call[], extra: Call[] = []) {
  let issued = 0;
  const entries: { [name: string]: unknown } = {};
  return {
    async request(
      path: string,
      options?: { method?: string; headers?: HeadersInit; body?: string },
    ) {
      const headers = new Headers(options?.headers);
      const auth = headers.get("authorization");
      const call: Call = {
        method: options?.method ?? "GET",
        path,
        ...(auth && { token: auth.slice("Bearer ".length) }),
        ...(options?.body && { body: JSON.parse(options.body) }),
      };
      calls.push(call);
      extra.push(call);
      if (path === "/auth/sessions")
        return new Response(JSON.stringify({ credential: "OWNER" }));
      if (path === "/auth/tokens" && call.method === "POST") {
        issued += 1;
        const body = call.body as {
          name: string;
          scope: string;
          profile: string;
        };
        entries[body.name] = {
          id: String(issued).padStart(32, "a"),
          kind: "token",
          name: body.name,
          scope: body.scope,
          profile: body.profile,
        };
        return new Response(JSON.stringify({ credential: `T${issued}` }));
      }
      if (path === "/auth/tokens")
        return new Response(JSON.stringify(Object.values(entries)));
      return new Response("{}", { status: 404 });
    },
    async cliBytes(argv: readonly string[]) {
      calls.push({ method: "CLI", path: argv.join(" ") });
      return {
        exitCode: 0,
        stdoutBytes: Buffer.alloc(0),
        stderrBytes: Buffer.alloc(0),
      };
    },
  };
}

it("provisions the rewrite as the Owner does over HTTP: a Session, then the Tokens in the recipe's order", () =>
  withScratch("recipe-setup", async (root) => {
    const database = join(root, "t.db");
    const handle = new Database(database);
    handle.run("PRAGMA user_version = 9");
    handle.close();
    const calls: Call[] = [];
    const recipe = recipes.get("http-m62-batch-edit") as Recipe;
    const session = await provisionRecipe(
      fakeSession(calls) as never,
      {
        role: "rewrite",
        recipe,
        passphrase: "pass",
        signal: new AbortController().signal,
      },
      { database },
    );
    expect(calls).toEqual([
      { method: "POST", path: "/auth/sessions", body: { passphrase: "pass" } },
      {
        method: "POST",
        path: "/auth/tokens",
        token: "OWNER",
        body: {
          name: "batch-read-write",
          profile: "default",
          scope: "read-write",
        },
      },
      {
        method: "POST",
        path: "/auth/tokens",
        token: "OWNER",
        body: {
          name: "batch-read-only",
          profile: "default",
          scope: "read-only",
        },
      },
      { method: "GET", path: "/auth/tokens", token: "OWNER" },
      { method: "GET", path: "/auth/tokens", token: "OWNER" },
    ]);
    expect([...session.recipe.credentials]).toEqual([
      ["owner", "OWNER"],
      ["writer", "T1"],
      ["reader", "T2"],
    ]);
    expect(session.bulkWriter).toEqual({
      id: `${"a".repeat(31)}1`,
      kind: "token",
      name: "batch-read-write",
      scope: "read-write",
      profile: "default",
    });
    expect((session.bulkReader as { name: string }).name).toBe(
      "batch-read-only",
    );
    expect(session.storeUserVersion).toBe(9);
    // It is the build's own: another database, another number.
    const other = join(root, "other.db");
    const second = new Database(other);
    second.run("PRAGMA user_version = 12");
    second.close();
    const again = await provisionRecipe(
      fakeSession([]) as never,
      {
        role: "rewrite",
        recipe: recipes.get("http-m62-import") as Recipe,
        passphrase: "pass",
        signal: new AbortController().signal,
      },
      { database: other },
    );
    expect(again.storeUserVersion).toBe(12);
  }));

it("provisions candidate 15 through its CLI login, which writes no operation, and reads the Token files from its HOME", () =>
  withScratch("recipe-setup", async (root) => {
    mkdirSync(join(root, ".todo-cli"));
    writeFileSync(
      join(root, ".todo-cli", "session_recipe-owner.json"),
      JSON.stringify({ token: "CANDIDATE-OWNER" }),
    );
    const database = join(root, "todo.db");
    const calls: Call[] = [];
    const recipe = recipes.get("http-m61-attachments") as Recipe;
    const session = await provisionRecipe(
      fakeSession(calls) as never,
      {
        role: "candidate",
        recipe,
        passphrase: "pass",
        signal: new AbortController().signal,
      },
      { home: root, database },
    );
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "CLI login --profile m61 --credential-profile recipe-owner --password-stdin --format json",
      "POST /auth/tokens",
      "POST /auth/tokens",
      "GET /auth/tokens",
    ]);
    expect(
      calls.slice(1).every(({ token }) => token === "CANDIDATE-OWNER"),
    ).toBe(true);
    expect(calls.slice(1, 3).map(({ body }) => body)).toEqual([
      { name: "writer", profile: "m61", scope: "read-write" },
      { name: "reader", profile: "m61", scope: "read-only" },
    ]);
    expect(session.attachmentWriter).toMatchObject({
      name: "writer",
      scope: "read-write",
      profile: "m61",
    });
    expect(session.database).toBe(database);
    expect(session.bulkWriter).toBeUndefined();
    expect(session.storeUserVersion).toBeUndefined();
  }));

it("reads no session field for a Scenario that reads none, and still holds the Owner under its label", () =>
  withScratch("recipe-setup", async (root) => {
    const calls: Call[] = [];
    const recipe = recipes.get("m7-9-refused-delete") as Recipe;
    const session = await provisionRecipe(
      fakeSession(calls) as never,
      {
        role: "rewrite",
        recipe,
        passphrase: "pass",
        signal: new AbortController().signal,
      },
      { database: join(root, "t.db") },
    );
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "POST /auth/sessions",
      "POST /auth/tokens",
    ]);
    expect([...session.recipe.credentials]).toEqual([
      ["m79-owner", "OWNER"],
      ["m79-delete-writer", "T1"],
    ]);
    const m54 = recipes.get("http-m54-series-occurrences") as Recipe;
    const second = await provisionRecipe(
      fakeSession([]) as never,
      {
        role: "rewrite",
        recipe: m54,
        passphrase: "pass",
        signal: new AbortController().signal,
      },
      { database: join(root, "t.db") },
    );
    // No step names the Owner, so it is not a label; only the Token is.
    expect([...second.recipe.credentials]).toEqual([
      ["m54-series-writer", "T1"],
    ]);
  }));

it("refuses a setup that returns anything but 200 and a Token that is not in the public list", () =>
  withScratch("recipe-setup", async (root) => {
    const recipe = recipes.get("http-m62-import") as Recipe;
    const refused = {
      async request() {
        return new Response("{}", { status: 401 });
      },
      async cliBytes() {
        return { exitCode: 0 };
      },
    };
    await expect(
      provisionRecipe(
        refused as never,
        {
          role: "rewrite",
          recipe,
          passphrase: "pass",
          signal: new AbortController().signal,
        },
        { database: join(root, "t.db") },
      ),
    ).rejects.toThrow("Recipe setup POST /auth/sessions returned 401");
    const base = fakeSession([]);
    const hidden = {
      ...base,
      async request(path: string, options?: { method?: string }) {
        if (path === "/auth/tokens" && (options?.method ?? "GET") === "GET")
          return new Response("[]");
        return base.request(path, options as never);
      },
    };
    await expect(
      provisionRecipe(
        hidden as never,
        {
          role: "rewrite",
          recipe,
          passphrase: "pass",
          signal: new AbortController().signal,
        },
        { database: join(root, "t.db") },
      ),
    ).rejects.toThrow('The public Token list has no "import-read-write"');
    const failed = {
      ...base,
      async cliBytes() {
        return { exitCode: 3 };
      },
    };
    await expect(
      provisionRecipe(
        failed as never,
        {
          role: "candidate",
          recipe,
          passphrase: "pass",
          signal: new AbortController().signal,
        },
        { home: root, database: join(root, "todo.db") },
      ),
    ).rejects.toThrow("Candidate login exited 3");
    await expect(
      provisionRecipe(
        base as never,
        {
          role: "candidate",
          recipe,
          passphrase: "pass",
          signal: new AbortController().signal,
        },
        { database: join(root, "todo.db") },
      ),
    ).rejects.toThrow("Candidate setup needs its scratch HOME");
  }));

it("reads the store's user_version without writing, and swaps a bearer label for its credential", () =>
  withScratch("recipe-setup", async (root) => {
    const database = join(root, "v.db");
    const handle = new Database(database);
    handle.run("PRAGMA user_version = 7");
    handle.close();
    expect(readUserVersion(database)).toBe(7);
    // Reading never creates a database: a path that is not there is an error and stays absent.
    expect(() => readUserVersion(join(root, "absent.db"))).toThrow();
    expect(existsSync(join(root, "absent.db"))).toBe(false);
    const credentials = new Map([
      ["writer", "TOKEN-W"],
      ["owner", "TOKEN-O"],
    ]);
    const input = { kind: "request", method: "GET", bearer: "writer" };
    expect(resolveBearer(input, credentials)).toEqual({
      kind: "request",
      method: "GET",
      bearer: "TOKEN-W",
    });
    // The step itself is not changed, a label the recipe does not know stays as written, and a step with no bearer passes through.
    expect(input.bearer).toBe("writer");
    expect(
      resolveBearer({ bearer: "invalid-credential" }, credentials),
    ).toEqual({ bearer: "invalid-credential" });
    expect(resolveBearer({ kind: "openapi" }, credentials)).toEqual({
      kind: "openapi",
    });
    expect(resolveBearer(null, credentials)).toBeNull();
    expect(resolveBearer({ bearer: 4 }, credentials)).toEqual({ bearer: 4 });
  }));
