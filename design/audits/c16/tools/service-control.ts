import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { waitFor } from "../../../../harness/scripts/electron/control-lease.ts";
import { loopbackPort } from "../../../../harness/src/listener.ts";
import { startGroup, untilAborted } from "../../../../harness/src/process-group.ts";
import { processText, requireReleasedListener } from "../../../../harness/src/rewrite/process-evidence.ts";

export function historyServiceControl({
  root, port, server, service, caller, signal, voided, report,
}: {
  root: string;
  port: number;
  server: string;
  service: ReturnType<typeof startGroup>;
  caller: ReturnType<typeof startGroup>;
  signal: AbortSignal;
  voided: () => boolean;
  report: (record: object) => void;
}) {
  const pgid = service.pgid;
  assert.ok(pgid);
  const flags = ["pause", "stop"] as const;
  let paused = false;
  return {
    async drive() {
      for (const [id, action] of flags.entries()) {
        const expected = JSON.stringify({ kind: "service-action", id, action });
        const emitted = () => caller.stdout.split("\n").includes(expected);
        await waitFor(() => emitted() || !caller.running || voided(), signal);
        if (!emitted() || voided()) return;
        assert.equal(processText(pgid, "comm="), server);
        assert.equal(Number(processText(pgid, "pgid=")), pgid);
        assert.equal(loopbackPort(pgid), port);
        if (action === "pause") {
          process.kill(-pgid, "SIGSTOP");
          paused = true;
          await waitFor(() => processText(pgid, "state=").startsWith("T"), signal);
        } else {
          assert.ok(paused);
          process.kill(-pgid, "SIGKILL");
          const status = await untilAborted(signal, () => service.exited);
          assert.equal(status.signal, "SIGKILL");
          requireReleasedListener(port);
          paused = false;
        }
        writeFileSync(join(root, `service-action-${id}.json`), JSON.stringify({ action }), {
          flag: "wx", mode: 0o600,
        });
        report({ kind: "service-action-confirmed", action, id, pgid, port });
      }
    },
    resumeForCleanup() {
      if (paused && service.running) {
        assert.equal(processText(pgid, "comm="), server);
        process.kill(-pgid, "SIGCONT");
        paused = false;
      }
    },
  };
}
