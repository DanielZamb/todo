import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

export interface ProcessUsage {
  /** CPU time the process has used since it started, in milliseconds. */
  readonly cpuMs: number;
  readonly rssMiB: number;
}

/** `ps` prints CPU time as `[[days-]hours:]minutes:seconds.hundredths`. */
export function parseCpuTime(text: string): number {
  const parts = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/u.exec(
    text.trim(),
  );
  assert.ok(parts, `Unknown ps time: ${JSON.stringify(text)}`);
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = parts;
  return Math.round(
    ((Number(days) * 24 + Number(hours)) * 3600 +
      Number(minutes) * 60 +
      Number(seconds)) *
      1000,
  );
}

const ps = (args: readonly string[]) => {
  const result = spawnSync("/bin/ps", args, {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

/** What the given processes have used between them. A process that has ended counts for nothing. */
export function usageOf(pids: readonly number[]): ProcessUsage {
  let cpuMs = 0;
  let rssKiB = 0;
  const rows = ps(["-A", "-o", "pid=,time=,rss="]).trim().split("\n");
  for (const row of rows) {
    const [pid, time, rss] = row.trim().split(/\s+/u);
    if (!time || !pids.includes(Number(pid))) continue;
    cpuMs += parseCpuTime(time);
    rssKiB += Number(rss);
  }
  return { cpuMs, rssMiB: rssKiB / 1024 };
}

/** A process and everything it started, by the parent each process names. */
export function processTree(root: number): readonly number[] {
  const children = new Map<number, number[]>();
  for (const row of ps(["-A", "-o", "pid=,ppid="]).trim().split("\n")) {
    const [pid, parent] = row.trim().split(/\s+/u).map(Number);
    if (pid === undefined || parent === undefined) continue;
    children.set(parent, [...(children.get(parent) ?? []), pid]);
  }
  const tree = [root];
  for (const pid of tree) tree.push(...(children.get(pid) ?? []));
  return tree;
}

/**
 * What the machine was doing: the load averages and the busiest programs. Only
 * a program's own name is kept, never its folder or arguments, since the
 * programs of the person at the machine are among them.
 */
export function hostLoad() {
  const uptime = spawnSync("/usr/bin/uptime", {
    encoding: "utf8",
    timeout: 2000,
  }).stdout;
  const averages = /load averages?: ([\d.]+),? ([\d.]+),? ([\d.]+)/u
    .exec(uptime)
    ?.slice(1)
    .map(Number);
  const busiest = ps(["-A", "-r", "-o", "pcpu=,comm="])
    .split("\n")
    .slice(0, 6)
    .map((row) => {
      const [, cpu, command] = /^\s*([\d.]+)\s+(.+)$/u.exec(row) ?? [];
      return { cpu: Number(cpu), name: command?.split("/").at(-1) ?? "" };
    });
  return { at: new Date().toISOString(), averages, busiest };
}

export interface PhaseUsage {
  readonly phase: string;
  readonly seconds: number;
  /** Share of one core, over the whole phase, from the CPU time used in it. */
  readonly cpuPercent: Readonly<Record<string, number>>;
  /** The busiest one-second reading in the phase. */
  readonly peakPercent: Readonly<Record<string, number>>;
  readonly rssMiB: Readonly<Record<string, number>>;
}

/**
 * Runs `work` and reads the CPU time of each named group of processes before,
 * after and once a second between. `ps -o pcpu` is not used: it is a decaying
 * average that still shows what happened before the phase.
 */
export async function measurePhase(
  phase: string,
  groups: Readonly<Record<string, () => readonly number[]>>,
  work: () => Promise<unknown>,
): Promise<PhaseUsage> {
  const names = Object.keys(groups);
  const read = () =>
    new Map(names.map((name) => [name, usageOf(groups[name]?.() ?? [])]));
  const share = (from: number, to: number, ms: number) =>
    Math.round((1000 * (to - from)) / ms) / 10;
  const first = read();
  const started = performance.now();
  const peaks = new Map<string, number>();
  let last = first;
  let lastAt = started;
  const timer = setInterval(() => {
    const now = read();
    const at = performance.now();
    for (const name of names)
      peaks.set(
        name,
        Math.max(
          peaks.get(name) ?? 0,
          share(
            last.get(name)?.cpuMs ?? 0,
            now.get(name)?.cpuMs ?? 0,
            at - lastAt,
          ),
        ),
      );
    last = now;
    lastAt = at;
  }, 1000);
  try {
    await work();
  } finally {
    clearInterval(timer);
  }
  const ms = performance.now() - started;
  const end = read();
  const each = (value: (name: string) => number) =>
    Object.fromEntries(names.map((name) => [name, value(name)]));
  return {
    phase,
    seconds: Math.round(ms / 100) / 10,
    cpuPercent: each((name) =>
      share(first.get(name)?.cpuMs ?? 0, end.get(name)?.cpuMs ?? 0, ms),
    ),
    peakPercent: each((name) => peaks.get(name) ?? 0),
    rssMiB: each((name) => Math.round(end.get(name)?.rssMiB ?? 0)),
  };
}
