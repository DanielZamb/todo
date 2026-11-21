import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export function benchInterval(
  workspace: string,
  report: (event: object) => void,
) {
  const snapshot = (phase: string) => {
    const commands = [
      ["/usr/bin/uptime"],
      [
        "/usr/sbin/sysctl",
        "hw.model",
        "hw.ncpu",
        "hw.memsize",
        "machdep.cpu.brand_string",
        "vm.swapusage",
      ],
      ["/usr/bin/sw_vers"],
      ["/bin/ps", "-A", "-r", "-o", "pid=,pcpu=,comm="],
    ] as const;
    report({
      kind: "load",
      phase,
      at: new Date().toISOString(),
      commands: commands.map(([file, ...args]) => {
        const result = spawnSync(file, args, {
          encoding: "utf8",
          timeout: 2000,
        });
        return {
          file,
          args,
          exitCode: result.status,
          signal: result.signal,
          stdout: result.stdout.split("\n").slice(0, 12).join("\n"),
          stderr: result.stderr,
        };
      }),
    });
  };
  function guard(phase: string) {
    const result = spawnSync(
      "/bin/sh",
      [join(workspace, "scripts/disk-guard.sh"), "batch"],
      { encoding: "utf8", timeout: 2000 },
    );
    report({
      kind: "guard",
      phase,
      exitCode: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
    });
    assert.equal(result.status, 0);
  }
  function quiet(phase: string) {
    const run = (name: string, args: string[]) => {
      const command = spawnSync(name, args, {
        encoding: "utf8",
        timeout: 2500,
      });
      return {
        stdout: command.stdout,
        stderr: command.stderr,
        exitCode: command.status,
      };
    };
    const hid = run("/usr/sbin/ioreg", ["-c", "IOHIDSystem", "-d", "4"]);
    const front = run("/usr/bin/lsappinfo", ["front"]);
    const info = run("/usr/bin/lsappinfo", [
      "info",
      "-only",
      "bundleID",
      "-only",
      "pid",
      front.stdout.trim(),
    ]);
    const rawHid = /"HIDIdleTime" = (\d+)/u.exec(hid.stdout)?.[1];
    const idleSeconds = Number(rawHid) / 1e9;
    report({
      kind: "quiet",
      phase,
      at: new Date().toISOString(),
      rawHid,
      idleSeconds,
      hid: { exitCode: hid.exitCode, stderr: hid.stderr },
      front,
      info,
    });
    assert.ok(
      hid.exitCode === 0 &&
        front.exitCode === 0 &&
        info.exitCode === 0 &&
        rawHid,
    );
    assert.ok(idleSeconds >= 300, `HID idle is ${idleSeconds} s at ${phase}`);
    return front.stdout.trim();
  }

  return { snapshot, guard, quiet };
}
