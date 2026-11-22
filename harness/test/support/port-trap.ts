import childProcess from "node:child_process";
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";

// The port trap (P1 13717444): a port-free test may not bind 4310 or 14310, nor start the isolation controls that listen on 14310.
// It is installed by the port-free project's setup file and throws at once, naming the test file, whatever the call form:
//  - a listen or bind on a reserved port through `net`, `http`, `https`, `dgram`, `Bun.serve`, `Bun.listen` or `Bun.udpSocket`;
//  - a spawn through `node:child_process` (spawn, spawnSync, exec, execSync, execFile, execFileSync, fork) or `Bun.spawn` and
//    `Bun.spawnSync` whose command line names `isolation-controls.mjs` or the port lock the controls run under.
// Every child it lets through gets `TODO_PORT_TRAP=1` in its environment, and `prepareIsolation` and the controls script refuse
// when it is set (harness/src/isolation.ts, harness/scripts/isolation-controls.mjs): a script a test runs as a child cannot start
// the controls either. Port 0 and the other ephemeral ports stay allowed: they conflict with nobody's lease.
export const reservedPorts: readonly number[] = [4310, 14310];
export const trapEnvironment = "TODO_PORT_TRAP";
const controls = /isolation-controls\.mjs|todo-harness-port-14310\.lock/u;

export class PortTrapError extends Error {
  override name = "PortTrapError";
}
export type Attempt = {
  readonly kind: string;
  readonly detail: string;
  readonly file: string;
};
export type PortTrap = {
  /** What was attempted so far, and not yet taken. */
  attempts(): readonly Attempt[];
  /** The attempts so far, which are then forgotten. */
  take(): readonly Attempt[];
  uninstall(): void;
};

function portOf(args: readonly unknown[]): number | undefined {
  const first = args[0];
  if (typeof first === "number") return first;
  if (typeof first === "string" && /^\d+$/u.test(first)) return Number(first);
  if (typeof first === "object" && first !== null && "port" in first) {
    const port = Number(first.port);
    return Number.isFinite(port) ? port : undefined;
  }
  return undefined;
}

const isOptions = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The same options with the trap's variable in the environment the child will get (the parent's, unless the caller chose one).
function withTrapEnvironment(args: unknown[], optionsAt: number): unknown[] {
  const next = [...args];
  const existing = next[optionsAt];
  const merged = (options: Record<string, unknown>) => ({
    ...options,
    env: {
      ...((options.env as Record<string, string> | undefined) ?? process.env),
      [trapEnvironment]: "1",
    },
  });
  if (isOptions(existing)) next[optionsAt] = merged(existing);
  else if (existing === undefined || typeof existing === "function")
    next.splice(optionsAt, 0, merged({}));
  return next;
}

type Target = Record<string, unknown>;

export function installPortTrap(
  options: { file?: () => string } = {},
): PortTrap {
  const file = options.file ?? (() => "(a port-free test file)");
  const attempts: Attempt[] = [];
  const restore: (() => void)[] = [];

  const refuse = (kind: string, detail: string): never => {
    const where = file();
    attempts.push({ kind, detail, file: where });
    throw new PortTrapError(
      `Port trap: ${kind} ${detail} in ${where}. A port-free test may not bind 4310 or 14310, nor start the isolation controls. ` +
        "Run it under the 14310 lease and list it in harness/test/support/leased.json (bun harness/scripts/port-free-leased.ts --write).",
    );
  };
  const wrap = (
    target: Target,
    name: string,
    around: (call: (...args: unknown[]) => unknown, args: unknown[]) => unknown,
  ) => {
    const original = target[name];
    if (typeof original !== "function") return;
    target[name] = function trapped(this: unknown, ...args: unknown[]) {
      return around(
        (...next: unknown[]) => Reflect.apply(original, this, next),
        args,
      );
    };
    restore.push(() => {
      target[name] = original;
    });
  };

  const guardBind =
    (kind: string) => (call: (...a: unknown[]) => unknown, args: unknown[]) => {
      const port = portOf(args);
      if (port !== undefined && reservedPorts.includes(port))
        refuse(kind, `on port ${port}`);
      return call(...args);
    };
  for (const [kind, prototype] of [
    ["net.Server.listen", net.Server.prototype],
    ["http.Server.listen", http.Server.prototype],
    ["https.Server.listen", https.Server.prototype],
  ] as const)
    wrap(prototype as unknown as Target, "listen", guardBind(kind));
  wrap(
    dgram.Socket.prototype as unknown as Target,
    "bind",
    guardBind("dgram.Socket.bind"),
  );
  const bun = (globalThis as { Bun?: Target }).Bun;
  if (bun) {
    wrap(bun, "serve", guardBind("Bun.serve"));
    wrap(bun, "listen", guardBind("Bun.listen"));
    wrap(bun, "udpSocket", guardBind("Bun.udpSocket"));
  }

  const lineOf = (command: unknown, args: unknown) =>
    [command, ...(Array.isArray(args) ? args : [])].map(String).join(" ");
  const guardSpawn =
    (kind: string, optionsAt: (args: unknown[]) => number) =>
    (call: (...a: unknown[]) => unknown, args: unknown[]) => {
      const line = lineOf(args[0], args[1]);
      if (controls.test(line)) refuse(kind, `of ${line.slice(0, 160)}`);
      return call(...withTrapEnvironment(args, optionsAt(args)));
    };
  const childTarget = childProcess as unknown as Target;
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "fork"])
    wrap(
      childTarget,
      name,
      guardSpawn(`child_process.${name}`, (args) =>
        Array.isArray(args[1]) ? 2 : 1,
      ),
    );
  for (const name of ["exec", "execSync"])
    wrap(
      childTarget,
      name,
      guardSpawn(`child_process.${name}`, () => 1),
    );
  if (bun)
    for (const name of ["spawn", "spawnSync"])
      wrap(bun, name, (call, args) => {
        const first = args[0];
        const command = isOptions(first) ? first.cmd : first;
        const line = lineOf(
          Array.isArray(command) ? command[0] : command,
          Array.isArray(command) ? command.slice(1) : [],
        );
        if (controls.test(line))
          refuse(`Bun.${name}`, `of ${line.slice(0, 160)}`);
        return call(...withTrapEnvironment(args, isOptions(first) ? 0 : 1));
      });

  return {
    attempts: () => [...attempts],
    take: () => attempts.splice(0, attempts.length),
    uninstall: () => {
      for (const undo of restore.splice(0, restore.length).reverse()) undo();
    },
  };
}
