import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { prepareArgv } from "../src/argv.ts";
import { parseDiagnosticsServerUrl } from "../src/diagnostics-shape.ts";
import { ErrorResponse } from "../src/output.ts";
import { runCli } from "../src/program.ts";
import { sessionFile } from "../src/session-files.ts";

const runA = "11111111-1111-4111-8111-111111111111";
const runB = "22222222-2222-4222-8222-222222222222";
const traceA = "33333333-3333-4333-8333-333333333333";
const spanA = "44444444-4444-4444-8444-444444444444";

const incomingBatch = {
  schema_version: 1,
  batch_id: runB,
  run: {
    run_id: runA,
    app: "cli",
    build_id: "deadbeef",
    contract_id: "unknown",
  },
  events: [
    {
      schema_version: 1,
      run_id: runA,
      process_role: "cli",
      build_id: "deadbeef",
      contract_id: "unknown",
      mode: "terminal",
      input_kind: "command",
      workload: "unknown",
      category: { inventory_id: "C01", subtype: "whoami" },
      sequence: 1,
      monotonic_ms: 12.5,
      clock_unit: "ms",
      trace_id: traceA,
      span_id: spanA,
      name: "ui.input.observed",
      action_id: spanA,
    },
  ],
};

async function captureRunCli(
  argvOrBuild: readonly string[] | ((home: string) => readonly string[]),
  setupHome?: (home: string) => void,
) {
  const scratch = createScratchDirectory("todo-cli-parity-");
  const origStdoutWrite = process.stdout.write.bind(process.stdout);
  const origStderrWrite = process.stderr.write.bind(process.stderr);
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];

  setupHome?.(scratch.path);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stdoutChunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    const cb = rest.find((arg) => typeof arg === "function") as
      | ((err?: Error | null) => void)
      | undefined;
    cb?.(null);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    stderrChunks.push(
      typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"),
    );
    const cb = rest.find((arg) => typeof arg === "function") as
      | ((err?: Error | null) => void)
      | undefined;
    cb?.(null);
    return true;
  }) as typeof process.stderr.write;

  try {
    const argv =
      typeof argvOrBuild === "function"
        ? argvOrBuild(scratch.path)
        : argvOrBuild;
    const exitCode = await runCli(argv, "test", { home: scratch.path });
    const homeEntries = readdirSync(scratch.path);
    return {
      exitCode,
      stdout: stdoutChunks.join(""),
      stderr: stderrChunks.join(""),
      homeEntries,
      hasTodoDir: existsSync(join(scratch.path, ".todo")),
      hasFirstRunMarker: existsSync(
        join(scratch.path, ".todo", ".first_run_disclaimer_seen"),
      ),
    };
  } finally {
    process.stdout.write = origStdoutWrite;
    process.stderr.write = origStderrWrite;
    scratch.remove();
  }
}

async function allocateClosedLoopbackPort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  if (!port || port === 14310) {
    throw new Error(`Unexpected closed loopback port: ${port}`);
  }
  return port;
}

describe("Wave 6 CLI parity fixes (#1-#3)", () => {
  it("refuses --wizard with --format json non-interactively before prompts or HOME writes", async () => {
    for (const argv of [
      ["--wizard", "--format", "json"],
      ["add", "--wizard", "--format", "json"],
      ["list", "--format=json", "--wizard=true"],
      ["list", "--wizard", "yes", "--format", "json"],
      ["diagnostics", "runs", "--wizard", "--format", "json"],
    ]) {
      const res = await captureRunCli(argv);
      expect(res.exitCode, argv.join(" ")).toBe(2);
      expect(res.stderr, argv.join(" ")).toBe("");
      expect(res.homeEntries, argv.join(" ")).toEqual([]);
      const parsed = Schema.decodeUnknownSync(ErrorResponse)(
        JSON.parse(res.stdout),
      );
      expect(parsed).toMatchObject({
        code: "invalid_args",
        message: "--wizard is interactive; omit it with --format json",
        exit_code: 2,
      });
    }

    const helpRes = await captureRunCli([
      "add",
      "--wizard",
      "--format",
      "json",
      "--help",
    ]);
    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stderr).toBe("");
    expect(helpRes.homeEntries).toEqual([]);

    for (const allowed of [
      ["add", "--", "--wizard", "--format", "json"],
      ["add", "--desc=--wizard", "--format", "json"],
      ["list", "--no-wizard", "--format", "json"],
      ["list", "--wizard=false", "--format", "json"],
    ]) {
      expect(
        () => prepareArgv(allowed).validate(),
        allowed.join(" "),
      ).not.toThrow();
    }
  });

  it("refuses diagnostics --follow --detail to stderr with exit 2 pre-auth under json, md, and table", async () => {
    for (const argv of [
      ["diagnostics", "--follow", "--detail", "--format", "json"],
      ["diagnostics", "--detail", "--follow", "--format=json"],
      [
        "diagnostics",
        "--follow=true",
        "--detail",
        "--server",
        "http://example.com",
        "--format",
        "json",
      ],
    ]) {
      const res = await captureRunCli(argv);
      expect(res.exitCode, argv.join(" ")).toBe(2);
      expect(res.stdout, argv.join(" ")).toBe("");
      expect(res.homeEntries, argv.join(" ")).toEqual([]);
      const parsed = Schema.decodeUnknownSync(ErrorResponse)(
        JSON.parse(res.stderr),
      );
      expect(parsed).toMatchObject({
        code: "invalid_args",
        message: "--detail cannot be used with --follow",
        exit_code: 2,
      });
    }

    for (const argv of [
      ["diagnostics", "--follow", "--detail"],
      ["diagnostics", "--follow", "--detail", "--format", "table"],
    ]) {
      const res = await captureRunCli(argv);
      expect(res.exitCode, argv.join(" ")).toBe(2);
      expect(res.stdout, argv.join(" ")).toBe("");
      expect(res.stderr).toContain("--detail cannot be used with --follow");
      expect(res.homeEntries).toEqual([]);
    }
  });

  it("validates --server loopback-only URLs and maps unreachable endpoints to server_unavailable exit 1", async () => {
    for (const [raw, expected] of [
      ["http://127.0.0.1:4311", "http://127.0.0.1:4311"],
      ["http://127.0.0.1:4311/", "http://127.0.0.1:4311"],
      ["http://localhost:4311", "http://localhost:4311"],
      ["http://[::1]:4311/", "http://[::1]:4311"],
      ["https://127.0.0.1:4311", "https://127.0.0.1:4311"],
    ] as const) {
      expect(parseDiagnosticsServerUrl(Option.some(raw)), raw).toBe(expected);
    }

    for (const bad of [
      "",
      "not-a-url",
      "ftp://127.0.0.1:4311",
      "http://example.com:4311",
      "http://0.0.0.0:4311",
      "http://127.0.0.2:4311",
      "http://192.168.1.5:4311",
      "http://user:pass@127.0.0.1:4311",
      "http://127.0.0.1:4311/api",
      "http://127.0.0.1:4311?x=1",
    ]) {
      for (const argv of [
        ["diagnostics", "--server", bad, "--format", "json"],
        ["diagnostics", "runs", "--server", bad, "--format", "json"],
        ["top", "--server", bad, "--format", "json"],
      ]) {
        const res = await captureRunCli(argv);
        expect(res.exitCode, argv.join(" ")).toBe(2);
        expect(res.homeEntries).toEqual([]);
        expect(JSON.parse(res.stdout)).toMatchObject({
          code: "invalid_args",
          exit_code: 2,
        });
      }
    }

    const closedPort = await allocateClosedLoopbackPort();
    for (const url of [
      `http://127.0.0.1:${closedPort}`,
      "http://127.0.0.1:9",
    ]) {
      const setup = (home: string) => {
        const database = join(home, "todo.db");
        writeFileSync(database, "");
        sessionFile(database, { profile: "default" }).save("ses_diag_unavail");
        writeFileSync(
          join(home, "batch.json"),
          JSON.stringify(incomingBatch),
          "utf8",
        );
      };
      for (const [expectMarker, makeArgv] of [
        [
          false,
          (home: string) => [
            "--db",
            join(home, "todo.db"),
            "diagnostics",
            "--server",
            url,
            "--format",
            "json",
          ],
        ],
        [
          false,
          (home: string) => [
            "--db",
            join(home, "todo.db"),
            "diagnostics",
            "runs",
            "--server",
            url,
            "--format",
            "json",
          ],
        ],
        [
          true,
          (home: string) => [
            "--db",
            join(home, "todo.db"),
            "diagnostics",
            "import",
            "--file",
            join(home, "batch.json"),
            "--server",
            url,
            "--format",
            "json",
          ],
        ],
        [
          false,
          (home: string) => [
            "--db",
            join(home, "todo.db"),
            "top",
            "--server",
            url,
            "--format",
            "json",
          ],
        ],
      ] as const) {
        const res = await captureRunCli(makeArgv, setup);
        expect(res.exitCode, url).toBe(1);
        expect(res.hasTodoDir, url).toBe(expectMarker);
        expect(res.hasFirstRunMarker, url).toBe(expectMarker);
        expect(JSON.parse(res.stdout)).toMatchObject({
          code: "server_unavailable",
          exit_code: 1,
        });
      }
    }
    // About 40 whole commands: 2 seconds alone, and more beside the other packages' tests.
  }, 30_000);

  it("exposes --server and subcommand flags in --help and registers todo schema descriptors", async () => {
    for (const [argv, expectedFlags] of [
      [
        ["diagnostics", "--help"],
        [
          "--server",
          "--detail",
          "--follow",
          "--interval",
          "import",
          "runs",
          "show",
          "export",
          "compare",
        ],
      ],
      [
        ["top", "--help"],
        ["--server", "--detail", "--interval"],
      ],
      [
        ["diagnostics", "import", "--help"],
        ["--file", "--dry-run", "--ndjson", "--server"],
      ],
      [
        ["diagnostics", "runs", "--help"],
        ["--cursor", "--ndjson", "--server"],
      ],
      [
        ["diagnostics", "show", "--help"],
        ["--run", "--ndjson", "--server"],
      ],
      [
        ["diagnostics", "export", "--help"],
        ["--run", "--cursor", "--ndjson", "--server"],
      ],
      [
        ["diagnostics", "compare", "--help"],
        ["--before", "--after", "--ndjson", "--server"],
      ],
    ] as const) {
      const helpRes = await captureRunCli(argv);
      expect(helpRes.exitCode, argv.join(" ")).toBe(0);
      expect(helpRes.homeEntries).toEqual([]);
      for (const flag of expectedFlags) {
        expect(helpRes.stdout, `${argv.join(" ")} missing ${flag}`).toContain(
          flag,
        );
      }
    }

    const aliasHelp = await captureRunCli(["help", "diagnostics", "compare"]);
    const directHelp = await captureRunCli([
      "diagnostics",
      "compare",
      "--help",
    ]);
    expect(aliasHelp.exitCode).toBe(0);
    expect(aliasHelp.stdout).toBe(directHelp.stdout);

    const listRes = await captureRunCli(["schema", "--list"]);
    expect(listRes.exitCode).toBe(0);
    const listJson = JSON.parse(listRes.stdout) as { commands: string[] };
    for (const cmd of [
      "diagnostics",
      "diagnostics import",
      "diagnostics runs",
      "diagnostics show",
      "diagnostics export",
      "diagnostics compare",
    ]) {
      expect(listJson.commands).toContain(cmd);
      const schemaRes = await captureRunCli(["schema", cmd]);
      expect(schemaRes.exitCode, cmd).toBe(0);
      const doc = JSON.parse(schemaRes.stdout) as {
        $schema?: string;
        $ref?: string;
        $defs?: Record<
          string,
          {
            type?: string;
            required?: unknown[];
            properties?: Record<string, unknown>;
          }
        >;
        type?: string;
        required?: unknown[];
        properties?: Record<string, unknown>;
      };
      expect(doc.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      const refName = doc.$ref?.replace(/^#\/\$defs\//u, "");
      const rootDef = refName ? doc.$defs?.[refName] : doc;
      expect(rootDef, cmd).toMatchObject({
        type: "object",
        required: expect.any(Array),
        properties: expect.any(Object),
      });
    }
  });
});
