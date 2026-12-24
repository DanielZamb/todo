import { expect, it } from "@effect/vitest";
import { formatServerVersion } from "@todo/contract/lifecycle";
import { ClientFailure } from "../../src/failures.ts";
import {
  createManagedServer,
  defaultServerPort,
  engineSidecarName,
  type ManagedServerPorts,
  type PortProbe,
  type RunCall,
  type RunResult,
  realHomeDatabaseMessage,
  serverDestination,
} from "../../src/managed-server/index.ts";
import { counter, memoryFiles } from "./memory-ports.ts";

const scratchHome = "/scratch/user-home";
const accountHome = "/accounts/real";
const bundled = "/app/Resources/bin/todo-server";
const bundledSidecar = `/app/Resources/bin/${engineSidecarName}`;
const basePlist = `${scratchHome}/Library/LaunchAgents/com.todo.server.plist`;

const failure = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    if (error instanceof ClientFailure) return error;
    throw error;
  }
  throw new Error("Expected ClientFailure");
};

function makeHarness(
  options: {
    readonly home?: string;
    readonly realHome?: string;
    readonly links?: Readonly<Record<string, string>>;
    readonly initialFiles?: Readonly<
      Record<string, "file" | "link" | "folder">
    >;
    readonly baseEnv?: Readonly<Record<string, string>>;
    readonly servicePath?: string;
    readonly probeResult?: PortProbe | ((port: number) => PortProbe);
    readonly bundledVersion?: { build: string; contract: string } | null;
    readonly installedVersion?: { build: string; contract: string } | null;
    readonly initialStatus?: {
      readonly installed: boolean;
      readonly loaded: boolean;
      readonly configuration: {
        readonly executable: string;
        readonly database: string;
        readonly port: number;
      } | null;
    };
    readonly unsupported?: string;
    readonly customRun?: (
      call: RunCall,
    ) => Promise<RunResult> | RunResult | undefined;
  } = {},
) {
  const home = options.home ?? scratchHome;
  const realHomePath = options.realHome ?? accountHome;
  const destination = serverDestination(home);
  const {
    files,
    calls: fsCalls,
    entries,
  } = memoryFiles(
    {
      [scratchHome]: "folder",
      [accountHome]: "folder",
      [bundled]: "file",
      [bundledSidecar]: "file",
      ...options.initialFiles,
    },
    { ...(options.links !== undefined ? { links: options.links } : {}) },
  );

  let current = options.initialStatus ?? {
    installed: false,
    loaded: false,
    configuration: null,
  };
  let bundledVer =
    options.bundledVersion === undefined
      ? { build: "b-new", contract: "c1" }
      : options.bundledVersion;
  let installedVer =
    options.installedVersion === undefined
      ? { build: "b-old", contract: "c1" }
      : options.installedVersion;

  const runCalls: RunCall[] = [];
  const probeCalls: number[] = [];

  const ports: ManagedServerPorts = {
    ...(options.unsupported !== undefined && {
      unsupported: options.unsupported,
    }),
    home,
    realHome: () => realHomePath,
    bundled,
    environment: () =>
      options.baseEnv ?? {
        PATH: "/usr/local/bin",
        HOME: "/should/be/overwritten",
        TODO_DB: "/stale/db.db",
        TODO_PORT: "4310",
        TODO_SERVICE_LABEL: "com.todo-cli.server",
        KEEP_ME: "yes",
      },
    servicePath: options.servicePath ?? "/custom/bin",
    files,
    unique: counter(),
    async probe(port) {
      probeCalls.push(port);
      if (typeof options.probeResult === "function")
        return options.probeResult(port);
      return options.probeResult ?? "free";
    },
    async run(call) {
      runCalls.push(call);
      const custom = await options.customRun?.(call);
      if (custom !== undefined) return custom;
      const [verb] = call.args;
      if (verb === "--version") {
        const ver = call.executable === bundled ? bundledVer : installedVer;
        if (ver === null)
          return { code: 1, stdout: "", stderr: "missing binary" };
        return { code: 0, stdout: `${formatServerVersion(ver)}\n`, stderr: "" };
      }
      const label = call.env.TODO_SERVICE_LABEL ?? "com.todo.server";
      if (verb === "install") {
        installedVer = bundledVer;
        current = {
          installed: true,
          loaded: true,
          configuration: {
            executable: call.executable,
            database: call.env.TODO_DB ?? "",
            port: Number(call.env.TODO_PORT ?? String(defaultServerPort)),
          },
        };
      } else if (verb === "uninstall") {
        current = { installed: false, loaded: false, configuration: null };
      }
      return {
        code: 0,
        stdout: `${JSON.stringify({
          build: bundledVer?.build ?? "b-new",
          contract: bundledVer?.contract ?? "c1",
          label,
          path: basePlist.replace("com.todo.server", label),
          installed: current.installed,
          loaded: current.loaded,
          configuration: current.configuration,
        })}\n`,
        stderr: "",
      };
    },
  };

  return {
    ports,
    destination,
    fsCalls,
    runCalls,
    probeCalls,
    entries,
    setBundledVersion(next: { build: string; contract: string } | null) {
      bundledVer = next;
    },
    setInstalledVersion(next: { build: string; contract: string } | null) {
      installedVer = next;
    },
  };
}

it("allows status and real-home .todo installs when HOME matches accountHome post-cutover while still refusing legacy folders", async () => {
  const okHarness = makeHarness({ home: accountHome });
  const okServer = createManagedServer(okHarness.ports);
  const statusReport = await okServer.status();
  expect(statusReport.label).toBe("com.todo.server");
  expect(statusReport.installed).toBe(false);
  const installedReport = await okServer.install({
    database: `${accountHome}/.todo/todo.db`,
    port: 4311,
  });
  expect(installedReport.installed).toBe(true);
  expect(installedReport.configuration?.database).toBe(
    `${accountHome}/.todo/todo.db`,
  );

  const blocked = makeHarness({
    home: accountHome,
    initialFiles: { "/scratch/real-alias": "link" },
    links: { "/scratch/real-alias": accountHome },
  });
  const blockedServer = createManagedServer(blocked.ports);
  for (const database of [
    `${accountHome}/Library/Application Support/Todo/todo.db`,
    "/scratch/real-alias/.todo-cli/todo.db",
  ]) {
    const err = await failure(() =>
      blockedServer.install({ database, port: 4311 }),
    );
    expect(err.code, database).toBe("real_home_refused");
    expect(err.exitCode, database).toBe(1);
    expect(err.message, database).toBe(realHomeDatabaseMessage);
  }
  const sameHomeLegacyErr = await failure(() =>
    blockedServer.install({
      database: `${accountHome}/.todo-cli/todo.db`,
      port: 4311,
    }),
  );
  expect(sameHomeLegacyErr.code).toBe("invalid_args");
  expect(sameHomeLegacyErr.exitCode).toBe(2);
  expect(blocked.runCalls).toEqual([]);
  expect(blocked.probeCalls).toEqual([]);
});

it("refuses install when canonicalized --db falls inside legacy realHome .todo-cli or Application Support/Todo while allowing realHome/.todo post-cutover", async () => {
  const { ports, runCalls, probeCalls } = makeHarness({
    initialFiles: {
      "/scratch/real-alias": "link",
    },
    links: { "/scratch/real-alias": accountHome },
  });
  const server = createManagedServer(ports);
  for (const database of [
    `${accountHome}/.todo-cli/todo.db`,
    `${accountHome}/Library/Application Support/Todo/todo.db`,
    "/scratch/real-alias/.todo-cli/sub/nested.db",
    "/scratch/real-alias/Library/Application Support/Todo/todo.db",
  ]) {
    const err = await failure(() => server.install({ database, port: 4311 }));
    expect(err.code, database).toBe("real_home_refused");
    expect(err.exitCode, database).toBe(1);
    expect(err.message, database).toBe(realHomeDatabaseMessage);
  }
  expect(runCalls).toEqual([]);
  expect(probeCalls).toEqual([]);

  const allowed = makeHarness({ home: scratchHome });
  const installed = await createManagedServer(allowed.ports).install({
    database: `${accountHome}/.todo/todo.db`,
    port: 4311,
  });
  expect(installed.installed).toBe(true);
  expect(installed.configuration?.database).toBe(
    `${accountHome}/.todo/todo.db`,
  );
});

it("keeps status strictly read-only: strips TODO_* from --version, adds /bin to PATH, never copies or installs", async () => {
  const { ports, runCalls, probeCalls, destination } = makeHarness({
    initialStatus: {
      installed: true,
      loaded: true,
      configuration: {
        executable: serverDestination(scratchHome).program,
        database: "/scratch/data/todo.db",
        port: 4411,
      },
    },
    bundledVersion: { build: "b-new", contract: "c1" },
    installedVersion: { build: "b-old", contract: "c1" },
  });
  const report = await createManagedServer(ports).status();
  expect(report).toEqual({
    label: "com.todo.server",
    path: basePlist,
    installed: true,
    loaded: true,
    configuration: {
      executable: destination.program,
      database: "/scratch/data/todo.db",
      port: 4411,
    },
    installedBuild: { build: "b-old", contract: "c1" },
    bundledBuild: { build: "b-new", contract: "c1" },
    needsUpdate: true,
    endpoint: "http://127.0.0.1:4411",
  });
  expect(probeCalls).toEqual([]);
  expect(runCalls.map((call) => call.args)).toEqual([
    ["status"],
    ["--version"],
    ["--version"],
  ]);
  for (const call of runCalls) {
    expect(call.env.HOME).toBe(scratchHome);
    expect(call.env.PATH).toBe("/custom/bin:/bin");
    expect(call.env.TODO_DB).toBeUndefined();
    expect(call.env.TODO_PORT).toBeUndefined();
    expect(call.env.TODO_ALLOWED_HOSTS).toBeUndefined();
    expect(call.env.TODO_SERVICE_LABEL).toBeUndefined();
    expect(call.env.KEEP_ME).toBe("yes");
  }
});

it("refuses occupied ports and skips probe for port 0 or already-loaded same port; stages sidecar then binary under HOME/.todo/server", async () => {
  const busy = makeHarness({ probeResult: "occupied" });
  const occupiedErr = await failure(() =>
    createManagedServer(busy.ports).install({
      database: "/scratch/data/todo.db",
      port: 4311,
    }),
  );
  expect(occupiedErr.code).toBe("managed_server_refused");
  expect(busy.entries.has(busy.destination.program)).toBe(false);

  // Free port 4311 install: checks status, probes port, copies pair to <HOME>/.todo/server, invokes destination binary
  const fresh = makeHarness({ probeResult: "free" });
  const report = await createManagedServer(fresh.ports).install({
    database: "/scratch/data/todo.db",
  });
  expect(fresh.probeCalls).toEqual([4311]);
  expect(fresh.entries.has(fresh.destination.sidecar)).toBe(true);
  expect(fresh.entries.has(fresh.destination.program)).toBe(true);
  expect(report.installed).toBe(true);
  expect(report.configuration).toEqual({
    executable: fresh.destination.program,
    database: "/scratch/data/todo.db",
    port: 4311,
  });
  expect(report.needsUpdate).toBe(false);
  expect(fresh.runCalls[1]?.executable).toBe(fresh.destination.program);
  expect(fresh.runCalls[1]?.args).toEqual(["install"]);
  expect(fresh.runCalls[1]?.env.TODO_DB).toBe("/scratch/data/todo.db");
  expect(fresh.runCalls[1]?.env.TODO_PORT).toBe("4311");

  // Port 0 skips probe
  const dynamic = makeHarness();
  await createManagedServer(dynamic.ports).install({
    database: "/scratch/data/todo.db",
    port: 0,
  });
  expect(dynamic.probeCalls).toEqual([]);

  // Loaded on same port skips external probe
  const reload = makeHarness({
    probeResult: "occupied",
    initialStatus: {
      installed: true,
      loaded: true,
      configuration: {
        executable: serverDestination(scratchHome).program,
        database: "/scratch/data/todo.db",
        port: 4411,
      },
    },
  });
  await createManagedServer(reload.ports).install({
    database: "/scratch/data/todo.db",
    port: 4411,
  });
  expect(reload.probeCalls).toEqual([]);
});

it("update, repair, and restart reuse saved configuration and handle custom paths & missing binaries properly", async () => {
  const customExe = "/scratch/custom/todo-server";
  const dest = serverDestination(scratchHome);

  // update replaces managed binary + sidecar and keeps saved port 4422
  const upd = makeHarness({
    initialStatus: {
      installed: true,
      loaded: true,
      configuration: {
        executable: dest.program,
        database: "/scratch/saved.db",
        port: 4422,
      },
    },
  });
  const updated = await createManagedServer(upd.ports).update();
  expect(upd.probeCalls).toEqual([]);
  expect(upd.entries.has(dest.sidecar)).toBe(true);
  expect(upd.entries.has(dest.program)).toBe(true);
  expect(updated.configuration?.port).toBe(4422);
  expect(updated.needsUpdate).toBe(false);

  // repair on custom executable does not copy into .todo/server
  const customRepair = makeHarness({
    initialFiles: { [customExe]: "file" },
    initialStatus: {
      installed: true,
      loaded: false,
      configuration: {
        executable: customExe,
        database: "/scratch/saved.db",
        port: 4423,
      },
    },
  });
  await createManagedServer(customRepair.ports).repair();
  expect(customRepair.entries.has(dest.program)).toBe(false);
  expect(
    customRepair.runCalls.find((c) => c.args[0] === "install")?.executable,
  ).toBe(customExe);

  // restart re-invokes installed executable without copying files and refuses if missing
  const rst = makeHarness({
    initialFiles: { [dest.program]: "file" },
    initialStatus: {
      installed: true,
      loaded: true,
      configuration: {
        executable: dest.program,
        database: "/scratch/saved.db",
        port: 4424,
      },
    },
  });
  await createManagedServer(rst.ports).restart();
  expect(rst.entries.has(dest.sidecar)).toBe(false);

  const missingExe = makeHarness({
    initialStatus: {
      installed: true,
      loaded: false,
      configuration: {
        executable: dest.program,
        database: "/scratch/saved.db",
        port: 4424,
      },
    },
  });
  const missErr = await failure(() =>
    createManagedServer(missingExe.ports).restart(),
  );
  expect(missErr.code).toBe("managed_server_refused");
});

it("maps non-managed labels and exit-1 Refusing to manage stderr to 'not ours' without touching files, and delegates uninstall strictly", async () => {
  const { ports, runCalls } = makeHarness();
  const badLabel = await failure(() =>
    createManagedServer(ports, { label: "com.todo-cli.server" }).status(),
  );
  expect(badLabel.code).toBe("managed_server_refused");
  expect(badLabel.message).toContain("not ours");
  expect(runCalls).toEqual([]);

  const notManagedLabel = makeHarness({
    customRun: (call) =>
      call.args[0] === "status"
        ? {
            code: 1,
            stdout: '{"refused":"not_managed_label"}\n',
            stderr: "blocked\n",
          }
        : undefined,
  });
  const notManagedLabelErr = await failure(() =>
    createManagedServer(notManagedLabel.ports).status(),
  );
  expect(notManagedLabelErr.code).toBe("managed_server_refused");
  expect(notManagedLabelErr.message).toContain("LaunchAgent label is not ours");

  const foreignStdout = makeHarness({
    customRun: (call) =>
      call.args[0] === "status"
        ? {
            code: 1,
            stdout: '{"refused":"foreign_plist"}\n',
            stderr: "blocked\n",
          }
        : undefined,
  });
  const foreignStdoutErr = await failure(() =>
    createManagedServer(foreignStdout.ports).status(),
  );
  expect(foreignStdoutErr.code).toBe("managed_server_refused");
  expect(foreignStdoutErr.message).toContain("LaunchAgent is not ours");

  const foreign = makeHarness({
    customRun: (call) =>
      call.args[0] === "status"
        ? {
            code: 1,
            stdout: "",
            stderr:
              "todo-server: Refusing to manage a foreign plist at /scratch/user-home/Library/LaunchAgents/com.todo.server.plist\n",
          }
        : undefined,
  });
  const foreignErr = await failure(() =>
    createManagedServer(foreign.ports).status(),
  );
  expect(foreignErr.code).toBe("managed_server_refused");
  expect(foreignErr.message).toContain("not ours");

  // uninstall passes custom TODO_SERVICE_LABEL and leaves files intact
  const dest = serverDestination(scratchHome);
  const rm = makeHarness({
    initialFiles: { [dest.program]: "file", [dest.sidecar]: "file" },
    initialStatus: {
      installed: true,
      loaded: true,
      configuration: {
        executable: dest.program,
        database: "/scratch/d.db",
        port: 4311,
      },
    },
  });
  const gone = await createManagedServer(rm.ports, {
    label: "com.todo.server.test1",
  }).uninstall();
  expect(gone.installed).toBe(false);
  expect(rm.runCalls[0]?.args).toEqual(["uninstall"]);
  expect(rm.runCalls[0]?.env.TODO_SERVICE_LABEL).toBe("com.todo.server.test1");
  expect(rm.entries.has(dest.program)).toBe(true);
  expect(rm.entries.has(dest.sidecar)).toBe(true);
});

it("refuses every operation where the platform has no managed server, before it reads or runs anything", async () => {
  const harness = makeHarness({
    unsupported: "The managed server needs macOS.",
  });
  const server = createManagedServer(harness.ports);
  for (const operation of [
    () => server.status(),
    () => server.install({ database: "/scratch/db/todo.db", port: 4311 }),
    () => server.uninstall(),
  ]) {
    const refused = await failure(operation);
    expect(refused.code).toBe("managed_server_refused");
    expect(refused.message).toBe("The managed server needs macOS.");
  }
  expect(harness.runCalls).toEqual([]);
  expect(harness.probeCalls).toEqual([]);
  expect(harness.fsCalls).toEqual([]);
});
