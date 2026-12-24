import { spawn } from "node:child_process";
import { expect, it } from "@effect/vitest";
import {
  hostLoad,
  measurePhase,
  parseCpuTime,
  processTree,
  usageOf,
} from "../scripts/normal-load/host.ts";

it("reads the CPU time ps prints", () => {
  expect(parseCpuTime("0:00.05")).toBe(50);
  expect(parseCpuTime("12:34.50")).toBe(754_500);
  expect(parseCpuTime(" 01:02:03 ")).toBe(3_723_000);
  expect(parseCpuTime("2-01:00:00")).toBe(176_400_000);
  expect(() => parseCpuTime("soon")).toThrow("Unknown ps time");
});

it.skipIf(process.platform !== "darwin")(
  "tells a busy process from an idle one, and names no folder",
  async () => {
    const busy = spawn("/bin/sh", ["-c", "while :; do :; done"]);
    const idle = spawn("/bin/sleep", ["30"]);
    try {
      const tree = processTree(process.pid);
      expect(tree).toContain(busy.pid);
      expect(tree).toContain(idle.pid);
      const usage = await measurePhase(
        "one busy",
        {
          busy: () => [busy.pid ?? 0],
          idle: () => [idle.pid ?? 0],
        },
        () => new Promise((resolve) => setTimeout(resolve, 700)),
      );
      expect(usage.cpuPercent.idle).toBeLessThan(5);
      expect(usage.cpuPercent.busy).toBeGreaterThan(5);
      expect(usageOf([idle.pid ?? 0]).rssMiB).toBeGreaterThan(0);
      const { averages, busiest } = hostLoad();
      expect(averages).toHaveLength(3);
      for (const { name } of busiest) expect(name).not.toContain("/");
    } finally {
      busy.kill("SIGKILL");
      idle.kill("SIGKILL");
    }
  },
);
