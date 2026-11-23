import childProcess, {
  exec as namedExec,
  execFile as namedExecFile,
  execFileSync as namedExecFileSync,
  execSync as namedExecSync,
  fork as namedFork,
  spawn as namedSpawn,
  spawnSync as namedSpawnSync,
} from "node:child_process";
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { prepareIsolation } from "../../src/isolation.ts";
import { installPortTrap, PortTrapError } from "./port-trap.ts";

// One attempt, run by port-trap.test.ts in a child under the section 5 sandbox profile, where the operating system itself denies
// binding 4310 and 14310: a trap that failed to fire could not bind either. It installs the trap, makes the attempt named by its
// argument and prints one JSON line: whether the trap threw, and what it said. The guard kinds run without the trap, with the trap's
// environment variable set by the parent, and show that `prepareIsolation` and the controls script refuse.
const kind = process.argv[2] ?? "";
const controlsScript = fileURLToPath(
  new URL("../../scripts/isolation-controls.mjs", import.meta.url),
);
const lock = "/tmp/todo-harness-port-14310.lock";
const lockf = [
  "/usr/bin/lockf",
  "-kt",
  "20",
  lock,
  "node",
  controlsScript,
  "outside",
  "/dev/null",
  "x",
  "",
  "/nonexistent",
] as const;
const bun = (globalThis as { Bun?: typeof Bun }).Bun as typeof Bun;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

// A named import of node:child_process is not rebound when the trap replaces the default object's properties (Bun): it reaches the
// trap only through Bun.spawn and Bun.spawnSync, which node:child_process calls underneath. Node's spawnSync reports a failed start in
// its result, not by throwing, and the async forms report it as an event or a callback error: each is read here as a throw.
const started = (running: childProcess.ChildProcess) =>
  new Promise<string>((resolve, reject) => {
    running.once("error", reject);
    running.once("spawn", () => resolve("spawned"));
    setTimeout(() => resolve("silent"), 3000);
  });
const finished = (start: (done: (error: Error | null) => void) => void) =>
  new Promise<string>((resolve, reject) =>
    start((error) => (error ? reject(error) : resolve("ran"))),
  );
const returned = (result: {
  error?: Error | undefined;
  status: number | null;
}) => {
  if (result.error) throw result.error;
  return `returned ${result.status}`;
};

const attempts: Record<string, () => unknown> = {
  "net.listen": () => net.createServer().listen(14310),
  "net.listen-options": () =>
    net.createServer().listen({ port: 14310, host: "127.0.0.1" }),
  "net.listen-4310": () => net.createServer().listen(4310),
  "net.listen-string": () => net.createServer().listen("14310"),
  "http.listen": () => http.createServer().listen(14310),
  "https.listen": () => https.createServer().listen(14310),
  "dgram.bind": () => dgram.createSocket("udp4").bind(14310),
  "Bun.serve": () => bun.serve({ port: 14310, fetch: () => new Response("") }),
  "Bun.listen": () =>
    bun.listen({ hostname: "127.0.0.1", port: 14310, socket: { data() {} } }),
  "Bun.udpSocket": () => bun.udpSocket({ port: 14310 }),
  "child_process.spawn": () => childProcess.spawn(lockf[0], lockf.slice(1)),
  "child_process.spawnSync": () =>
    childProcess.spawnSync(lockf[0], lockf.slice(1)),
  "child_process.execFile": () =>
    childProcess.execFile(lockf[0], lockf.slice(1), () => undefined),
  "child_process.execFileSync": () =>
    childProcess.execFileSync(lockf[0], lockf.slice(1)),
  "child_process.exec": () =>
    childProcess.exec(lockf.join(" "), () => undefined),
  "child_process.execSync": () => childProcess.execSync(lockf.join(" ")),
  "child_process.fork": () => childProcess.fork(controlsScript, ["outside"]),
  "child_process.named-spawn": () =>
    started(namedSpawn(lockf[0], lockf.slice(1))),
  "child_process.named-spawnSync": () =>
    returned(namedSpawnSync(lockf[0], lockf.slice(1))),
  "child_process.named-execFile": () =>
    finished((done) => namedExecFile(lockf[0], lockf.slice(1), done)),
  "child_process.named-execFileSync": () =>
    namedExecFileSync(lockf[0], lockf.slice(1)),
  "child_process.named-exec": () =>
    finished((done) => namedExec(lockf.join(" "), done)),
  "child_process.named-execSync": () => namedExecSync(lockf.join(" ")),
  "child_process.named-fork": () =>
    started(namedFork(controlsScript, ["outside"])),
  "Bun.spawn": () => bun.spawn([...lockf]),
  "Bun.spawn-options": () => bun.spawn({ cmd: [...lockf] }),
  "Bun.spawnSync": () => bun.spawnSync([...lockf]),
  // A child the trap lets through carries the trap's variable.
  "env.child_process": () =>
    childProcess
      .spawnSync(process.execPath, [
        "-e",
        "process.stdout.write(process.env.TODO_PORT_TRAP ?? 'unset')",
      ])
      .stdout.toString(),
  "env.Bun.spawnSync": () =>
    bun
      .spawnSync([
        process.execPath,
        "-e",
        "process.stdout.write(process.env.TODO_PORT_TRAP ?? 'unset')",
      ])
      .stdout.toString(),
  "env.explicit": () =>
    childProcess
      .spawnSync(
        process.execPath,
        ["-e", "process.stdout.write(process.env.TODO_PORT_TRAP ?? 'unset')"],
        { env: { PATH: process.env.PATH ?? "" } },
      )
      .stdout.toString(),
  // Allowed: an ephemeral port.
  "net.listen-ephemeral": () => {
    const server = net.createServer().listen(0, "127.0.0.1");
    server.close();
    return "listened";
  },
};

async function run() {
  if (kind.startsWith("guard.")) {
    if (kind === "guard.unset") delete process.env.TODO_PORT_TRAP;
    if (kind === "guard.script") {
      const result = namedSpawnSync(
        bun.which("node") ?? "node",
        [controlsScript, "outside", "/dev/null", "x", "", "/nonexistent"],
        { env: process.env, encoding: "utf8", timeout: 15_000 },
      );
      return {
        kind,
        status: result.status,
        stderr: result.stderr.slice(0, 200),
      };
    }
    try {
      const { command } = await prepareIsolation(
        process.cwd(),
        { ...process.env } as Record<string, string>,
        "outside",
      );
      return { kind, threw: false, ran: command[0] };
    } catch (error) {
      return {
        kind,
        threw: true,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
  const trap = installPortTrap({ file: () => `probe:${kind}` });
  // The probe was itself started by a trapped test, so it inherited the variable, and so would any child it starts. The env kinds clear it
  // first: a child can then carry it only if the trap put it there.
  if (kind.startsWith("env.")) delete process.env.TODO_PORT_TRAP;
  const attempt = attempts[kind];
  if (!attempt) return { kind, error: "unknown kind" };
  try {
    const value = await attempt();
    await wait(300);
    return {
      kind,
      outcome: "returned",
      trapped: false,
      value,
      attempts: trap.attempts().length,
    };
  } catch (error) {
    return {
      kind,
      outcome: "threw",
      trapped:
        error instanceof PortTrapError ||
        (error instanceof Error && error.message.includes("Port trap:")),
      message: error instanceof Error ? error.message : String(error),
      attempts: trap.attempts().length,
    };
  }
}

process.on("uncaughtException", (error: Error & { code?: string }) => {
  console.log(
    JSON.stringify({
      kind,
      trapped: false,
      uncaught: error.code ?? error.message,
    }),
  );
  process.exit(0);
});
console.log(JSON.stringify(await run()));
process.exit(0);
