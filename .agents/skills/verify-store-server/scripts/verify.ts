#!/usr/bin/env bun
import { join } from "node:path";
import { driveInstance, FEATURE_NAMES, type FeatureName } from "./recipes.ts";
import { cleanupInstance, doctorInstance, launchInstance } from "./runtime.ts";

type Command = "launch" | "doctor" | "drive" | "cleanup" | "all";

interface ParsedCli {
  readonly help: boolean;
  readonly command: Command | undefined;
  readonly bin: string | undefined;
  readonly profile: string | undefined;
  readonly evidenceDir: string | undefined;
  readonly runId: string | undefined;
  readonly state: string | undefined;
  readonly feature: "all" | FeatureName;
  readonly json: boolean;
}

function usage(): string {
  return [
    "verify-store-server — Sandboxed verification harness for Todo store, HTTP API, SSE feed, and migrator",
    "",
    "Usage:",
    "  bun --no-install .agents/skills/verify-store-server/scripts/verify.ts <command> [options]",
    "",
    "Commands:",
    "  launch   [--bin <path>] [--profile <name>] [--evidence-dir <dir>] [--run-id <id>] [--json]",
    "  doctor   --state <state.json> [--json]",
    "  drive    --state <state.json> [--feature all|health-and-auth|tasks-and-occ|dependencies-and-sse|snapshots-and-migrator] [--json]",
    "  cleanup  --state <state.json> [--json]",
    "  all      [--bin <path>] [--profile <name>] [--feature all|...] [--evidence-dir <dir>] [--run-id <id>] [--json]",
    "  --help   Show this help message and exit 0",
  ].join("\n");
}

function parseCli(argv: readonly string[]): ParsedCli {
  if (argv.includes("--help") || argv.includes("-h")) {
    return {
      help: true,
      command: undefined,
      bin: undefined,
      profile: undefined,
      evidenceDir: undefined,
      runId: undefined,
      state: undefined,
      feature: "all",
      json: false,
    };
  }

  const rawCmd = argv[0];
  if (
    rawCmd !== "launch" &&
    rawCmd !== "doctor" &&
    rawCmd !== "drive" &&
    rawCmd !== "cleanup" &&
    rawCmd !== "all"
  ) {
    throw new Error(
      `Expected subcommand (launch|doctor|drive|cleanup|all); run with --help for usage.`,
    );
  }

  let bin: string | undefined;
  let profile: string | undefined;
  let evidenceDir: string | undefined;
  let runId: string | undefined;
  let state: string | undefined;
  let feature: "all" | FeatureName = "all";
  let json = false;

  const take = (idx: number, flag: string): [string, number] => {
    const value = argv[idx + 1];
    if (value === undefined || value.length === 0 || value.startsWith("--")) {
      throw new Error(`${flag} requires a value`);
    }
    return [value, idx + 1];
  };

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    switch (arg) {
      case "--json":
        json = true;
        break;
      case "--bin": {
        const [v, next] = take(i, arg);
        bin = v;
        i = next;
        break;
      }
      case "--profile": {
        const [v, next] = take(i, arg);
        profile = v;
        i = next;
        break;
      }
      case "--evidence-dir": {
        const [v, next] = take(i, arg);
        evidenceDir = v;
        i = next;
        break;
      }
      case "--run-id": {
        const [v, next] = take(i, arg);
        runId = v;
        i = next;
        break;
      }
      case "--state": {
        const [v, next] = take(i, arg);
        state = v;
        i = next;
        break;
      }
      case "--feature": {
        const [v, next] = take(i, arg);
        if (v !== "all" && !(FEATURE_NAMES as readonly string[]).includes(v)) {
          throw new Error(
            `Invalid --feature ${JSON.stringify(v)}: expected all | ${FEATURE_NAMES.join(" | ")}`,
          );
        }
        feature = v as "all" | FeatureName;
        i = next;
        break;
      }
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }
  }

  return {
    help: false,
    command: rawCmd,
    bin,
    profile,
    evidenceDir,
    runId,
    state,
    feature,
    json,
  };
}

function emit(jsonMode: boolean, payload: unknown, humanLine: string): void {
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanLine}\n`);
  }
}

async function main(): Promise<void> {
  const cli = parseCli(process.argv.slice(2));
  if (cli.help || cli.command === undefined) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  switch (cli.command) {
    case "launch": {
      const state = await launchInstance({
        bin: cli.bin,
        profile: cli.profile,
        evidenceDir: cli.evidenceDir,
        runId: cli.runId,
      });
      emit(
        cli.json,
        state,
        `Launched sandboxed todo-server pid=${state.pid} port=${state.port} state=${join(state.evidenceDir, "state.json")}`,
      );
      return;
    }
    case "doctor": {
      if (!cli.state) throw new Error("doctor requires --state <state.json>");
      const result = await doctorInstance(cli.state);
      emit(
        cli.json,
        result,
        `doctor: ${result.ok ? "OK" : "FAILED"} (pid=${result.details.pid}, port=${result.details.port}, engine=${result.details.engineVersion})`,
      );
      if (!result.ok) {
        for (const err of result.errors) {
          process.stderr.write(`  - ${err}\n`);
        }
        process.exitCode = 2;
      }
      return;
    }
    case "drive": {
      if (!cli.state) throw new Error("drive requires --state <state.json>");
      const summary = await driveInstance(cli.state, cli.feature);
      emit(
        cli.json,
        summary,
        `drive: ${summary.ok ? "PASS" : "FAIL"} (${summary.features.length} feature(s))`,
      );
      if (!summary.ok) process.exitCode = 1;
      return;
    }
    case "cleanup": {
      if (!cli.state) throw new Error("cleanup requires --state <state.json>");
      const cleaned = await cleanupInstance(cli.state);
      emit(
        cli.json,
        cleaned,
        `cleanup: ${cleaned.ok ? "OK" : "FAILED"} (pgid=${cleaned.pgid}, signal=${cleaned.signalSent}, evidence=${cleaned.evidenceDir})`,
      );
      if (!cleaned.ok) process.exitCode = 1;
      return;
    }
    case "all": {
      const state = await launchInstance({
        bin: cli.bin,
        profile: cli.profile,
        evidenceDir: cli.evidenceDir,
        runId: cli.runId,
      });
      const statePath = join(state.evidenceDir, "state.json");
      let doctorResult: Awaited<ReturnType<typeof doctorInstance>> | undefined;
      let driveResult: Awaited<ReturnType<typeof driveInstance>> | undefined;
      let runError: unknown;
      try {
        doctorResult = await doctorInstance(statePath);
        if (!doctorResult.ok) {
          throw new Error(`Doctor failed: ${doctorResult.errors.join("; ")}`);
        }
        driveResult = await driveInstance(statePath, cli.feature);
      } catch (err) {
        runError = err;
      } finally {
        const cleanupResult = await cleanupInstance(statePath);
        if (runError === undefined) {
          const ok =
            Boolean(doctorResult?.ok) &&
            Boolean(driveResult?.ok) &&
            cleanupResult.ok;
          emit(
            cli.json,
            {
              ok,
              state,
              doctor: doctorResult,
              drive: driveResult,
              cleanup: cleanupResult,
            },
            `all: ${ok ? "PASS" : "FAIL"} (evidence=${state.evidenceDir})`,
          );
          if (!ok) process.exitCode = 1;
        }
      }
      if (runError !== undefined) {
        throw runError;
      }
    }
  }
}

main().catch((error) => {
  process.stderr.write(
    `verify-store-server: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
