import { spawnSync } from "node:child_process";
import { userInfo } from "node:os";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";

// The owner-folder guard on Windows, where one folder has several spellings: `C:\x`, `C:/x`, Git Bash's `/c/x`, any
// case, and %USERPROFILE% in each shell's form. The home is read at runtime, so no machine path is written here.
const script = fileURLToPath(
  new URL("../../scripts/guard-bash.ts", import.meta.url),
);
const home = userInfo().homedir;
const forward = home.replaceAll("\\", "/");
const gitBash = forward.replace(
  /^([A-Za-z]):/,
  (_, drive: string) => `/${drive.toLowerCase()}`,
);
const folder = [".todo", ".todo-cli"] as const;

const status = (tool: string, input: unknown, cwd = `${home}\\work\\repo`) =>
  spawnSync(process.execPath, [script], {
    input: JSON.stringify({ tool_name: tool, tool_input: input, cwd }),
    encoding: "utf8",
    timeout: 20_000,
  }).status;

describe.runIf(process.platform === "win32")("the guard on Windows", () => {
  it.concurrent.each([
    ...folder.map((name) => `ls "${home}\\${name}"`),
    ...folder.map((name) => `ls ${forward}/${name}/todo.db`),
    `ls ${gitBash}/${folder[0]}`,
    `ls ${forward.toUpperCase()}/${folder[0]}`,
    `cmd /c dir %USERPROFILE%\\${folder[0]}`,
    `powershell -c "ls $env:USERPROFILE\\${folder[0]}"`,
    `ls "$USERPROFILE/${folder[1]}"`,
  ])(
    "refuses %s",
    (command) => {
      expect(status("Bash", { command })).toBe(2);
    },
    60_000,
  );

  it.concurrent.each([
    `ls ${forward}/work/${folder[0]}`,
    `ls ${forward}/${folder[0]}s`,
    `ls C:/scratch/${folder[0]}/todo.db`,
    "ls",
  ])(
    "passes %s",
    (command) => {
      expect(status("Bash", { command })).toBe(0);
    },
    60_000,
  );

  it("reads the paths of the file and search tools the same way", () => {
    const named = `${home}\\${folder[0]}\\todo.db`;
    expect(status("Read", { file_path: named })).toBe(2);
    expect(status("Edit", { file_path: named.toLowerCase() })).toBe(2);
    expect(status("Read", { file_path: `..\\..\\${folder[0]}\\x` })).toBe(2);
    expect(status("Glob", { path: home, pattern: "**/*.db" })).toBe(2);
    expect(status("Grep", { path: "C:\\", pattern: "x" })).toBe(2);
    expect(status("Read", { file_path: `${home}\\work\\a.ts` })).toBe(0);
    expect(status("Glob", { path: `${home}\\work`, pattern: "*.ts" })).toBe(0);
    expect(basename(home)).not.toBe("");
  }, 60_000);
});
