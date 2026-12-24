import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Schema } from "effect";

const Ready = Schema.Struct({
  name: Schema.Literal("todo-server"),
  build: Schema.NonEmptyString,
  state: Schema.Literal("ready"),
  engine: Schema.Struct({ version: Schema.String, sourceId: Schema.String }),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
});
const readyLine = Schema.decodeUnknownSync(Schema.fromJsonString(Ready), {
  onExcessProperty: "error",
});
export type Ready = typeof Ready.Type;

type Ended = {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
};

export function launchServer(
  binary: string,
  home: string,
  env: {
    TODO_DB?: string;
    TODO_PORT?: string;
    TODO_ALLOWED_HOSTS?: string;
    TODO_ATTACHMENT_ROOT?: string;
    TODO_DIAGNOSTICS_RECORDING?: string;
  } = {},
  cwd = join(home, "elsewhere"),
) {
  mkdirSync(cwd, { mode: 0o700, recursive: true });
  const tmp = join(home, "tmp");
  mkdirSync(tmp, { mode: 0o700, recursive: true });
  const childrenEnv = {
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TODO_PORT: "0",
    ...env,
  };
  const child = spawn(binary, [], { cwd, env: childrenEnv, stdio: "pipe" });
  child.stdin.end();
  const result = waitForExit(child);
  let stopped: Promise<Ended> | undefined;

  const ready = new Promise<Ready>((resolve, reject) => {
    const deadline = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Packaged server did not announce readiness"));
    }, 7000);
    const lines = createInterface(child.stdout);
    function clear() {
      clearTimeout(deadline);
      lines.close();
    }
    lines.once("line", (line) => {
      clear();
      try {
        const announced = readyLine(line);
        const evidence = process.env.TODO_HTTP_TEST_EVIDENCE;
        if (evidence)
          appendFileSync(
            evidence,
            `${JSON.stringify({ pid: child.pid, ...announced })}\n`,
          );
        resolve(announced);
      } catch (error) {
        reject(error);
      }
    });
    void result.then((end) => {
      clear();
      reject(
        new Error(
          `Packaged server exit ${end.code ?? end.signal}: ${end.stderr.trim()}`,
        ),
      );
    }, reject);
  });
  void ready.catch(() => undefined);

  function stop() {
    stopped ??= (async () => {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGTERM");
      const deadline = setTimeout(() => child.kill("SIGKILL"), 5000);
      try {
        const end = await result;
        // The signal first: an exit by signal has a null code, and `null !== 0`
        // would not say which signal ended the server.
        assert.equal(end.signal, null);
        assert.equal(end.code, 0);
        return end;
      } finally {
        clearTimeout(deadline);
      }
    })();
    return stopped;
  }

  return { child, result, ready, stop };
}

function waitForExit(child: ChildProcessWithoutNullStreams) {
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  return new Promise<Ended>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) =>
      resolve({ code, signal, stdout, stderr }),
    );
  });
}
