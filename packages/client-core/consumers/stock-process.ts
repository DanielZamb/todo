import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { serverRequired } from "../src/index.ts";

export function stockProcess(binary: string, database: string) {
  const child = spawn(binary, [], {
    env: {
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE ?? process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      PATH: process.env.PATH,
      TODO_DB: database,
      TODO_PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    stdout += text;
  });
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    stderr += text;
  });
  const status = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  const exited = status.then(
    () =>
      serverRequired(
        stderr.trim().replace(/^todo-server: /u, "") ||
          "The Todo server exited during startup.",
      ),
    () => serverRequired("Could not start the Todo server."),
  );

  return {
    status,
    exited,
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
    async stop() {
      if (child.exitCode === null) child.kill("SIGTERM");
      assert.equal(await status, 0);
    },
  };
}
