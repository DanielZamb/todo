import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { App } from "electron";

export function scratchRecord(
  kind: string,
  fields: Record<string, unknown> = {},
) {
  process.stdout.write(`${JSON.stringify({ kind, ...fields })}\n`);
}

export function configureScratch(app: App) {
  const home = process.env.HOME;
  const tmp = process.env.TMPDIR;
  const port = Number(process.env.TODO_ELECTRON_SCRATCH_PORT);
  const replacement = process.env.TODO_ELECTRON_SCRATCH_REPLACEMENT_PORT;
  const ports =
    replacement === undefined ? [port] : [port, Number(replacement)];
  const control = process.env.TODO_ELECTRON_CONTROLS;
  if (
    !home ||
    !tmp ||
    !control ||
    ports.some(
      (port) =>
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535 ||
        port === 4310 ||
        port === 14310,
    )
  )
    throw new Error("Scratch launch requires the scratch supervisor.");

  const temp = realpathSync(
    execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
      timeout: 1000,
    }).trim(),
  );
  const root = dirname(home);
  const privateDirectory = (path: string) => {
    const info = lstatSync(path);
    return (
      info.isDirectory() &&
      (info.mode & 0o777) === 0o700 &&
      info.uid === process.getuid?.() &&
      realpathSync(path) === path
    );
  };
  if (
    dirname(root) !== temp ||
    home !== join(root, "home") ||
    tmp !== join(root, "tmp") ||
    ![root, home, tmp].every(privateDirectory)
  )
    throw new Error("Scratch HOME and TMPDIR must be private run directories.");

  const userData = join(home, "user-data");
  const logs = join(home, "logs");
  mkdirSync(userData, { mode: 0o700 });
  mkdirSync(logs, { mode: 0o700 });
  app.setPath("home", home);
  app.setPath("userData", userData);
  app.setPath("sessionData", userData);
  app.setPath("temp", tmp);
  app.setAppLogsPath(logs);

  const command: unknown = JSON.parse(control);
  if (
    !command ||
    typeof command !== "object" ||
    !("command" in command) ||
    typeof command.command !== "string" ||
    !("args" in command) ||
    !Array.isArray(command.args) ||
    !command.args.every((item: unknown) => typeof item === "string")
  )
    throw new Error("Missing scratch isolation controls.");

  const controls = execFileSync(command.command, command.args, {
    encoding: "utf8",
    timeout: 15_000,
  }).trim();
  if (!controls.includes("inherited: all four controls reproduced"))
    throw new Error("Scratch isolation controls did not complete.");
  scratchRecord("electron-main-controls", {
    pid: process.pid,
    controls,
    home,
    userData,
    port,
  });
  return { ports, database: join(home, "t.db") };
}
