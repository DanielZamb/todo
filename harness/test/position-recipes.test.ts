import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { type Recipe, recipes } from "../src/position-recipes.ts";
import {
  provisionRecipe,
  readUserVersion,
  recipeDriver,
  resolveBearer,
} from "../src/recipe-setup.ts";
import { withScratch } from "../src/scratch.ts";

const scenarioOf = (id: string) =>
  JSON.parse(
    readFileSync(new URL(`../scenarios/${id}.json`, import.meta.url), "utf8"),
  ) as {
    steps: {
      id: string;
      input: {
        bearer?: string;
        segments?: string[];
        kind?: string;
        method?: string;
      };
      expect: { path: string; value?: unknown }[];
    }[];
  };

/** The Scenarios whose setup is Tokens alone. The two that need seeded data have no recipe. */
const ids = [
  "http-m54-series-occurrences",
  "http-m61-attachments",
  "http-m62-batch-edit",
  "http-m62-import",
  "m7-9-missing-targets",
  "m7-9-refused-delete",
];
/** Profiles a Scenario names on purpose without ever creating them, and a bearer it sends as written to be refused. */
const absent: Record<string, string[]> = {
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
      steps.flatMap(({ input }) =>
        input.segments?.[0] === "profiles" && input.segments[1] !== undefined
          ? [input.segments[1]]
          : [],
      ),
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

it("opens an auth-window before the first refusal key that repeats, for the Scenarios that have one, and needs none otherwise", () => {
  const repeating: Record<string, number> = {};
  for (const id of ids) {
    const steps = scenarioOf(id).steps;
    const repeats = [...refusalKeys(id).values()]
      .filter((at) => at.length > 1)
      .map((at) => at[0] as number);
    const windows = steps.flatMap(({ input }, at) =>
      input.kind === "auth-window" ? [at] : [],
    );
    if (repeats.length === 0) {
      expect([id, windows]).toEqual([id, []]);
      continue;
    }
    const first = Math.min(...repeats);
    repeating[id] = first;
    // One window, right before the first repeated key: the arm that can write the extra row starts early in a minute.
    expect([id, windows.length]).toEqual([id, 1]);
    expect([id, windows[0]]).toEqual([id, first - 1]);
    const window = steps[windows[0] as number];
    expect(window?.input).toEqual({ kind: "auth-window" });
    expect(window?.expect).toEqual([{ path: "/ready", value: true }]);
  }
  // Which Scenarios repeat a refusal key, and from which step: the window sits one step before it.
  expect(repeating).toEqual({
    "http-m62-import": 7,
    "http-m61-attachments": 49,
  });
  expect(scenarioOf("http-m62-import").steps[6]?.id).toBe("im-window");
  expect(scenarioOf("http-m61-attachments").steps[48]?.id).toBe("at-window");
});

it("answers an auth-window step from the audit steps, not the HTTP Driver", async () => {
  const evidence: unknown[] = [];
  const reply = await recipeDriver({
    now: () => Date.UTC(2026, 10, 22, 15, 0, 10),
  })({
    session: {} as never,
    input: { kind: "auth-window" },
    signal: new AbortController().signal,
    recordEvidence: (raw: unknown) => evidence.push(raw),
  } as never);
  expect(reply).toEqual({ ready: true });
  expect(evidence).toEqual([
    { kind: "auth-window", second_before: 10, waited_ms: 0 },
  ]);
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
