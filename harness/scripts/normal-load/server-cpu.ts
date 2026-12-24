import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withScratch } from "../../src/scratch.ts";
import { hostLoad, measurePhase, type PhaseUsage } from "./host.ts";
import { startScratchServer } from "./scratch-server.ts";
import { seedTasks } from "./seed.ts";

// What a todo-server costs while nobody uses it, while clients are connected, while Diagnostics is open and while Tasks are being
// edited, on a machine in ordinary use (nothing waits for a quiet host; the load is written down instead).
//
//   bun --no-install harness/scripts/normal-load/server-cpu.ts <report.json> <tasks> <edits each> <seconds> <name>=<bin folder>...
//
// Each <bin folder> holds todo-server, todo and what they load. The servers are measured one after the other, never together.

const [report, tasksArg, editsArg, secondsArg, ...pairs] =
  process.argv.slice(2);
const tasks = Number(tasksArg);
const edits = Number(editsArg);
const seconds = Number(secondsArg);
assert.ok(report && isAbsolute(report) && pairs.length > 0);
assert.ok(tasks > 0 && edits >= 0 && seconds >= 5);

const results: {
  name: string;
  host: ReturnType<typeof hostLoad>;
  phases: PhaseUsage[];
}[] = [];
for (const pair of pairs) {
  const [name, bin] = pair.split("=");
  assert.ok(name && bin && isAbsolute(bin), `Not <name>=<folder>: ${pair}`);
  await withScratch("load", async (root, env) => {
    const server = await startScratchServer({ root, env, name, bin });
    try {
      const rows = await seedTasks(server, tasks, edits);
      await delay(3000);
      const host = hostLoad();
      const phases: PhaseUsage[] = [];
      const measure = async (phase: string, work: () => Promise<unknown>) => {
        const usage = await measurePhase(
          phase,
          { server: () => [server.pid] },
          work,
        );
        phases.push(usage);
        console.log(
          `${name}\t${phase}\t${usage.cpuPercent.server}% (peak ${usage.peakPercent.server}%)\t${usage.rssMiB.server} MiB`,
        );
      };
      const wait = () => delay(seconds * 1000);
      await measure("idle", wait);
      const routes = ["events", "patches"] as const;
      const supported: (typeof routes)[number][] = [];
      for (const route of routes) {
        try {
          const probe = await server.openStream(route);
          await probe.close();
          supported.push(route);
        } catch {
          // Candidate 15 has no patches route.
        }
      }
      for (const route of supported)
        for (const count of [1, 4]) {
          const streams = await Promise.all(
            Array.from({ length: count }, () => server.openStream(route)),
          );
          await delay(1500);
          await measure(
            `${count} ${route} stream${count > 1 ? "s" : ""}`,
            wait,
          );
          for (const stream of streams) await stream.close();
        }
      const poll = async () => {
        const end = performance.now() + seconds * 1000;
        while (performance.now() < end) {
          await (await server.request("/diagnostics")).json();
          await delay(1000);
        }
      };
      await measure("diagnostics polled", poll);
      const open = await server.openStream(supported.at(-1) ?? "events");
      await measure("edits, 10 a second", async () => {
        const end = performance.now() + seconds * 1000;
        for (let turn = 0; performance.now() < end; turn++) {
          const row = rows[3 + (turn % 20) * 8];
          if (row) {
            const { version, row_version } = await (
              await server.request(`${server.path}/tasks/${row.id}`)
            ).json();
            await server.request(`${server.path}/tasks/${row.id}`, {
              method: "PATCH",
              body: {
                from_version: version ?? row_version,
                changes: { description: `Turn ${turn}` },
              },
            });
          }
          await delay(100);
        }
      });
      await open.close();
      await measure("idle after the edits", wait);
      results.push({ name, host, phases });
    } finally {
      await server.stop();
    }
  });
}
writeFileSync(report, `${JSON.stringify(results, null, 2)}\n`, { mode: 0o600 });
