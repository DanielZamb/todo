import { spawn } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, vi } from "@effect/vitest";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { runCli } from "../src/program.ts";
import { transportPeer, type WireRequest } from "./transport-peer.ts";

export const lan = "http://192.168.1.20:4311";
export const tailnet = "https://desk.example-tailnet.ts.net";
export const token = `tok_${"a".repeat(64)}`;
export const session = `ses_${"b".repeat(64)}`;
const main = join(import.meta.dirname, "../src/main.ts");

export const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

export function scratchHome() {
  const scratch = createScratchDirectory("cli-remote-");
  cleanups.push(scratch.remove);
  const directory = join(scratch.path, ".todo");
  return {
    home: scratch.path,
    directory,
    file: join(directory, "remotes.json"),
    /** Every file below the home with its text and time, to prove that a command wrote nothing. */
    files: () =>
      readdirSync(scratch.path, { recursive: true, encoding: "utf8" })
        .sort()
        .map((name) => {
          const path = join(scratch.path, name);
          const { mtimeMs, mode } = statSync(path);
          return [
            name,
            mode,
            mtimeMs,
            statSync(path).isFile() ? readFileSync(path, "utf8") : null,
          ];
        }),
  };
}
export type Home = ReturnType<typeof scratchHome>;

/** Runs one command in this process. Only commands that name a remote host belong here: a bare one would look for 4310. */
export async function todo({ home }: Home, ...argv: readonly string[]) {
  const written = { stdout: "", stderr: "" };
  const original = {
    stdout: process.stdout.write,
    stderr: process.stderr.write,
  };
  vi.stubEnv("TODO_DB", undefined);
  const capture =
    (stream: "stdout" | "stderr") =>
    (chunk: string | Uint8Array, ...rest: unknown[]) => {
      written[stream] += Buffer.from(chunk as Uint8Array).toString("utf8");
      const done = rest.find((part) => typeof part === "function");
      (done as (() => void) | undefined)?.();
      return true;
    };
  process.stdout.write = capture("stdout") as typeof process.stdout.write;
  process.stderr.write = capture("stderr") as typeof process.stderr.write;
  try {
    const exitCode = await runCli([...argv], "test", { home });
    return { exitCode, ...written };
  } finally {
    process.stdout.write = original.stdout;
    process.stderr.write = original.stderr;
    vi.unstubAllEnvs();
  }
}

export async function todoJson(home: Home, ...argv: readonly string[]) {
  const { stdout, ...rest } = await todo(home, ...argv, "--format", "json");
  return { ...rest, stdout, json: JSON.parse(stdout) };
}

/** The same command as a process of its own, which is the way to give it a stdin. */
export function todoWithInput(
  home: Home,
  input: string,
  ...argv: readonly string[]
) {
  return todoProcess(home, argv, { input }).done;
}

export function todoProcess(
  home: Home,
  argv: readonly string[],
  {
    input = "",
    env = {},
  }: {
    readonly input?: string;
    readonly env?: Readonly<Record<string, string>>;
  } = {},
) {
  const child = spawn(process.execPath, ["--no-install", main, ...argv], {
    env: {
      PATH: process.env.PATH,
      HOME: home.home,
      USERPROFILE: home.home,
      TMPDIR: home.home,
      TODO_PORT: "0",
      ...env,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const written = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk) => {
    written.stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    written.stderr += chunk;
  });
  child.stdin.end(input);
  const done = new Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
  }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (exitCode) => resolve({ exitCode, ...written }));
  });
  return { child, written, done };
}

export const profile = {
  id: "work",
  name: "Work",
  created_at: "2030-01-01T00:00:00Z",
  updated_at: "2030-01-01T00:00:00Z",
  open_task_count: 1,
  inbox_task_count: 0,
};

export const credential = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "session",
  name: null,
  profile: null,
  scope: "read-write",
  created_at: "2030-01-01T00:00:00Z",
  expires_at: "2030-02-01T00:00:00Z",
  revoked_at: null,
};

/** A Todo server as far as these commands ask it. */
export async function host(
  answer: (request: WireRequest) => object | undefined = () => undefined,
) {
  const peer = await transportPeer((request) => {
    const other = answer(request);
    if (other) return other;
    if (request.path === "/health")
      return {
        service: "todo-server",
        contract: "0",
        build: "a".repeat(40),
        contract_major: 1,
      };
    if (request.path === "/auth/session") return credential;
    if (request.path === "/profiles") return [profile];
    return "close" as never;
  });
  cleanups.push(peer.close);
  return {
    ...peer,
    calls: () =>
      peer.requests
        .filter(({ path }) => path !== "/health")
        .map(
          ({ method, path, authorization }) =>
            `${method} ${path} ${authorization ?? "-"}`,
        ),
  };
}

/** An address on this computer where nothing listens. */
export async function closedRoute() {
  const peer = await transportPeer(() => "close");
  await peer.close();
  return peer.origin;
}
