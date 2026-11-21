import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Schema } from "effect";
import {
  type Candidate15Session,
  runScenario,
  type ScenarioDriver,
  withCandidate15Build,
  withCandidate15Runner,
} from "../src/index.ts";

const [mode, path, third, fourth, ...extra] = process.argv.slice(2);
if (
  !path ||
  !isAbsolute(path) ||
  !third ||
  extra.length ||
  (mode === "--build" ? !fourth : mode !== "--built" || fourth)
)
  throw new Error(
    "Usage: discovery.ts --built <verified bin directory> <evidence directory> | --build <source repo> <pnpm store> <evidence directory>",
  );
const logs = fourth ?? third;
mkdirSync(logs, { recursive: true });

const signal = new AbortController();
for (const name of ["SIGINT", "SIGTERM"] as const)
  process.once(name, () => signal.abort(new Error(name)));

const json = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const strings = Schema.decodeUnknownSync(Schema.Array(Schema.String));
const onGroupExit = (pgid: number, remaining: number) =>
  console.log(JSON.stringify({ pgid, remaining }));

const http: ScenarioDriver<Candidate15Session> = async ({
  session,
  input,
  signal,
}) => {
  assert.equal(input, "/openapi.json");
  const res = await session.request("/openapi.json", { signal });
  return {
    status: res.status,
    contentType: res.headers.get("content-type")?.split(";")[0] ?? null,
    body: json(await res.text()),
  };
};
const cli: ScenarioDriver<Candidate15Session> = async ({ session, input }) => {
  const argv = strings(input);
  const result = await session.cli(argv);
  console.log(
    JSON.stringify({ argv, exit: result.exitCode, signal: result.signal }),
  );
  return {
    ...result,
    body:
      argv.includes("json") || argv[0] === "schema"
        ? json(result.stdout)
        : null,
  };
};

const discovery = {
  id: "ledger-c15-discovery",
  normalize: [],
  steps: [
    {
      id: "served-openapi",
      surface: "http",
      input: "/openapi.json",
      expect: [
        { path: "/status", value: 200 },
        { path: "/contentType", value: "application/json" },
        { path: "/body/openapi", value: "3.1.0" },
      ],
    },
    {
      id: "cli-version",
      surface: "cli",
      input: ["--version"],
      expect: [{ path: "/exitCode", value: 0 }],
    },
    {
      id: "cli-root-help",
      surface: "cli",
      input: ["--help", "--format", "json"],
      expect: [{ path: "/exitCode", value: 0 }],
    },
    {
      id: "cli-nested-help",
      surface: "cli",
      input: ["diagnostics", "compare", "--help", "--format", "json"],
      expect: [{ path: "/exitCode", value: 0 }],
    },
    {
      id: "cli-incompatible-routing-flags",
      surface: "cli",
      input: ["--direct", "--require-server", "--format", "json", "list"],
      expect: [
        { path: "/exitCode", value: 2 },
        { path: "/body/code", value: "invalid_args" },
        { path: "/body/exit_code", value: 2 },
      ],
    },
  ],
};

async function discover(binDirectory: string) {
  console.log(JSON.stringify({ binDirectory }));
  await withCandidate15Runner(
    {
      binDirectory,
      signal: AbortSignal.any([signal.signal, AbortSignal.timeout(120_000)]),
      onIsolation: console.log,
      onGroupExit,
      onListen: (pgid, port) => console.log(JSON.stringify({ pgid, port })),
    },
    async (candidate) => {
      console.log(JSON.stringify(candidate.identity));
      const result = await runScenario(discovery, {
        withSession: (use) =>
          candidate.withSession((session) => {
            console.log(
              JSON.stringify({
                home: session.home,
                database: session.database,
                port: session.port,
              }),
            );
            return use(session);
          }),
        drivers: { cli, http },
        signal: signal.signal,
      });
      writeFileSync(join(logs, "discovery.json"), JSON.stringify(result));
      assert.equal(result.kind, "passed");

      await candidate.withSession(async (session) => {
        console.log(
          JSON.stringify({
            home: session.home,
            database: session.database,
            port: session.port,
          }),
        );
        const names = ["todo"];
        const records: { name: string; text: string }[] = [];
        for (const name of names) {
          if (name === "reset-passphrase") continue;
          const argv = [
            ...(name === "todo" ? [] : name.split(" ")),
            "--help",
            "--format",
            "json",
          ];
          const result = await session.cli(argv);
          console.log(
            JSON.stringify({
              argv,
              exit: result.exitCode,
              signal: result.signal,
            }),
          );
          assert.equal(result.exitCode, 0);
          const { text } = Schema.decodeUnknownSync(
            Schema.fromJsonString(Schema.Struct({ text: Schema.String })),
          )(result.stdout);
          records.push({ name, text });
          const children =
            text.match(
              /\nSUBCOMMANDS\n([\s\S]*?)(?=\n[A-Z][A-Z ]+\n|$)/,
            )?.[1] ?? "";
          for (const match of children.matchAll(/^ {2}([a-z][a-z-]*)\s/gm))
            names.push(
              name === "todo" ? String(match[1]) : `${name} ${match[1]}`,
            );
          assert.equal(new Set(names).size, names.length);
          assert.ok(names.length < 100);
        }
        const schemas: Record<string, Schema.Json> = {};
        const advertised = await session.cli(["schema", "--list"]);
        console.log(
          JSON.stringify({
            argv: ["schema", "--list"],
            exit: advertised.exitCode,
            signal: advertised.signal,
          }),
        );
        assert.equal(advertised.exitCode, 0);
        const { commands } = Schema.decodeUnknownSync(
          Schema.fromJsonString(
            Schema.Struct({ commands: Schema.Array(Schema.String) }),
          ),
        )(advertised.stdout);
        assert.deepEqual(
          [...commands].sort(),
          [...names.slice(1), "help", "error"].sort(),
        );
        for (const name of commands) {
          const result = await session.cli(["schema", name]);
          console.log(
            JSON.stringify({
              argv: ["schema", name],
              exit: result.exitCode,
              signal: result.signal,
            }),
          );
          assert.equal(result.exitCode, 0);
          schemas[name] = json(result.stdout);
        }
        writeFileSync(join(logs, "help.json"), JSON.stringify(records));
        writeFileSync(join(logs, "schemas.json"), JSON.stringify(schemas));
      });
    },
  );
}
if (mode === "--built") {
  await discover(path);
} else {
  await withCandidate15Build(
    {
      sourceRepo: path,
      pnpmStore: third,
      signal: signal.signal,
      onLog: console.log,
      onGroupExit,
    },
    discover,
  );
  console.log("Candidate 15 build released");
}
