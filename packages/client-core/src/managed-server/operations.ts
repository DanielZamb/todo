import {
  type ManagedServerConfiguration,
  ManagedServerRefusal,
  ManagedServerStatus,
  managedServiceLabel,
  parseServerVersion,
} from "@todo/contract/lifecycle";
import { Option, Schema } from "effect";
import { runtimeFailure } from "../failures.ts";
import { copyServerPair } from "./copy-pair.ts";
import { serverEnvironment } from "./environment.ts";
import {
  checkInstallInput,
  checkManagedLabel,
  isManagedProgram,
  normalizedPath,
  refuseRealHome,
  refuseRealHomeDatabase,
} from "./guards.ts";
import type { ManagedServerPorts, RunResult } from "./ports.ts";
import { endpointOf, type ManagedServerReport, needsUpdate } from "./report.ts";

export const defaultServerPort = 4311;

export type ManagedServerInstallRequest = {
  readonly database: string;
  readonly port?: number;
};

export interface ManagedServer {
  status(signal?: AbortSignal): Promise<ManagedServerReport>;
  install(
    request: ManagedServerInstallRequest,
    signal?: AbortSignal,
  ): Promise<ManagedServerReport>;
  update(signal?: AbortSignal): Promise<ManagedServerReport>;
  repair(signal?: AbortSignal): Promise<ManagedServerReport>;
  restart(signal?: AbortSignal): Promise<ManagedServerReport>;
  uninstall(signal?: AbortSignal): Promise<ManagedServerReport>;
}

const decodeStatus = Schema.decodeUnknownSync(ManagedServerStatus);
const decodeRefusal = Schema.decodeUnknownOption(ManagedServerRefusal);
const versionTimeoutMs = 5_000;
const verbTimeoutMs = 30_000;

function stripServerPrefix(text: string): string {
  return text.trim().replace(/^todo-server:\s*/u, "");
}

function parseLifecycleRefusal(
  stdout: string,
): ManagedServerRefusal | undefined {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const decoded = decodeRefusal(parsed);
    return Option.isSome(decoded) ? decoded.value : undefined;
  } catch {
    return undefined;
  }
}

function classifyChildFailure(verb: string, result: RunResult) {
  const detail = stripServerPrefix(result.stderr);
  const suffix = detail.length > 0 ? ` ${detail}` : "";
  if (result.code === 1) {
    const refusal = parseLifecycleRefusal(result.stdout);
    if (refusal?.refused === "not_managed_label") {
      return runtimeFailure(
        "managed_server_refused",
        `That LaunchAgent label is not ours and was left untouched.${suffix}`,
      );
    }
    if (refusal?.refused === "foreign_plist") {
      return runtimeFailure(
        "managed_server_refused",
        `That LaunchAgent is not ours and was left untouched.${suffix}`,
      );
    }
    if (/Refusing to manage\b/u.test(result.stderr)) {
      return runtimeFailure(
        "managed_server_refused",
        `That LaunchAgent is not ours and was left untouched.${suffix}`,
      );
    }
  }
  return runtimeFailure(
    "managed_server_failed",
    `Server ${verb} failed (${result.code}): ${detail || "unknown error"}`,
  );
}

function parseLifecycleStatus(verb: string, stdout: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw runtimeFailure(
      "managed_server_failed",
      `Server ${verb} returned invalid JSON.`,
    );
  }
  try {
    return decodeStatus(parsed);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw runtimeFailure(
      "managed_server_failed",
      `Server ${verb} returned an unexpected status payload: ${detail}`,
    );
  }
}

async function readVersion(
  ports: ManagedServerPorts,
  executable: string,
  env: Readonly<Record<string, string>>,
  signal: AbortSignal,
) {
  try {
    const result = await ports.run({
      executable,
      args: ["--version"],
      env,
      timeoutMs: versionTimeoutMs,
      signal,
    });
    return result.code === 0 ? parseServerVersion(result.stdout) : null;
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
}

/**
 * Creates a headless managed-server lifecycle orchestrator backed by injected file, process, and network ports.
 * Enforces the pre-M8-6 real-HOME guard as a source constant with no bypass and never installs automatically.
 */
export function createManagedServer(
  ports: ManagedServerPorts,
  options: { readonly label?: string } = {},
): ManagedServer {
  const label = options.label ?? managedServiceLabel;
  const controllerSignal = (signal?: AbortSignal) =>
    signal ?? new AbortController().signal;

  const makeEnv = (
    configuration?: Pick<ManagedServerConfiguration, "database" | "port">,
  ) =>
    serverEnvironment({
      base: ports.environment(),
      home: ports.home,
      path: ports.servicePath,
      ...(label !== managedServiceLabel ? { label } : {}),
      ...(configuration !== undefined ? { configuration } : {}),
    });

  const makeVersionEnv = () =>
    serverEnvironment({
      base: ports.environment(),
      home: ports.home,
      path: ports.servicePath,
    });

  async function preflight() {
    if (ports.unsupported !== undefined)
      throw runtimeFailure("managed_server_refused", ports.unsupported);
    await refuseRealHome(ports);
    checkManagedLabel(label);
  }

  async function runVerb(
    executable: string,
    verb: "status" | "install" | "uninstall",
    signal: AbortSignal,
    configuration?: Pick<ManagedServerConfiguration, "database" | "port">,
  ) {
    const result = await ports.run({
      executable,
      args: [verb],
      env: makeEnv(configuration),
      timeoutMs: verbTimeoutMs,
      signal,
    });
    if (result.code !== 0) throw classifyChildFailure(verb, result);
    return parseLifecycleStatus(verb, result.stdout);
  }

  async function toReport(
    lifecycle: ManagedServerStatus,
    signal: AbortSignal,
  ): Promise<ManagedServerReport> {
    const versionEnv = makeVersionEnv();
    const bundledBuild = await readVersion(
      ports,
      ports.bundled,
      versionEnv,
      signal,
    );
    const installedBuild = lifecycle.configuration
      ? await readVersion(
          ports,
          lifecycle.configuration.executable,
          versionEnv,
          signal,
        )
      : null;
    return {
      label: lifecycle.label,
      path: lifecycle.path,
      installed: lifecycle.installed,
      loaded: lifecycle.loaded,
      configuration: lifecycle.configuration,
      installedBuild,
      bundledBuild,
      needsUpdate: needsUpdate(
        lifecycle.installed,
        installedBuild,
        bundledBuild,
      ),
      endpoint: endpointOf(lifecycle.configuration),
    };
  }

  async function requireInstalledConfiguration(signal: AbortSignal) {
    const current = await runVerb(ports.bundled, "status", signal);
    if (!current.installed || current.configuration === null) {
      throw runtimeFailure(
        "managed_server_refused",
        "No managed server is installed. Install it first.",
      );
    }
    checkInstallInput(current.configuration, ports.home);
    await refuseRealHomeDatabase(current.configuration.database, ports);
    return current.configuration;
  }

  return {
    async status(signal) {
      await preflight();
      const abortSignal = controllerSignal(signal);
      const current = await runVerb(ports.bundled, "status", abortSignal);
      return toReport(current, abortSignal);
    },

    async install(request, signal) {
      await preflight();
      const abortSignal = controllerSignal(signal);
      const port = request.port ?? defaultServerPort;
      checkInstallInput({ database: request.database, port }, ports.home);
      await refuseRealHomeDatabase(request.database, ports);
      const current = await runVerb(ports.bundled, "status", abortSignal);
      const alreadyLoadedSamePort =
        current.loaded && current.configuration?.port === port;
      if (port !== 0 && !alreadyLoadedSamePort) {
        const probeResult = await ports.probe(port, abortSignal);
        if (probeResult === "occupied") {
          throw runtimeFailure(
            "managed_server_refused",
            `Port ${port} is already in use on 127.0.0.1. Choose another port.`,
          );
        }
      }
      const destination = await copyServerPair(ports);
      const configuration = {
        database: normalizedPath(request.database),
        port,
      };
      const installedStatus = await runVerb(
        destination.program,
        "install",
        abortSignal,
        configuration,
      );
      return toReport(installedStatus, abortSignal);
    },

    async update(signal) {
      await preflight();
      const abortSignal = controllerSignal(signal);
      const saved = await requireInstalledConfiguration(abortSignal);
      const destination = await copyServerPair(ports);
      const updated = await runVerb(
        destination.program,
        "install",
        abortSignal,
        saved,
      );
      return toReport(updated, abortSignal);
    },

    async repair(signal) {
      await preflight();
      const abortSignal = controllerSignal(signal);
      const saved = await requireInstalledConfiguration(abortSignal);
      const executable = isManagedProgram(saved.executable, ports.home)
        ? (await copyServerPair(ports)).program
        : saved.executable;
      const repaired = await runVerb(executable, "install", abortSignal, saved);
      return toReport(repaired, abortSignal);
    },

    async restart(signal) {
      await preflight();
      const abortSignal = controllerSignal(signal);
      const saved = await requireInstalledConfiguration(abortSignal);
      const executableInfo = await ports.files.lstat(saved.executable);
      if (!executableInfo?.file || executableInfo.symlink) {
        throw runtimeFailure(
          "managed_server_refused",
          "The installed managed server binary is missing or is a symbolic link. Run repair first.",
        );
      }
      const restarted = await runVerb(
        saved.executable,
        "install",
        abortSignal,
        saved,
      );
      return toReport(restarted, abortSignal);
    },

    async uninstall(signal) {
      await preflight();
      const abortSignal = controllerSignal(signal);
      const removed = await runVerb(ports.bundled, "uninstall", abortSignal);
      return toReport(removed, abortSignal);
    },
  };
}
