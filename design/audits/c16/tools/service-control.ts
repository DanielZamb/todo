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

// The Dependency dialog's states (P1 8ee817a3, E1): the Driver asks for one service action at a time on stdout and waits for the
// confirmation file, as the history-state scene does. Here the actions are `pause` (SIGSTOP) and `resume` (SIGCONT): one write is held
// open while the pending state is captured, then released. Only the supervisor signals, only the scratch server it recorded, and only
// after the same three checks: the process is the server binary, it leads its own group, and it listens on the recorded port. A pause
// that is not released within `holdMs` is released by the supervisor itself, and `resumeForCleanup` runs before every group stop.
export function dependencyServiceControl({
  root, port, server, service, caller, signal, voided, report, holdMs = 8000,
}: {
  root: string;
  port: number;
  server: string;
  service: ReturnType<typeof startGroup>;
  caller: ReturnType<typeof startGroup>;
  signal: AbortSignal;
  voided: () => boolean;
  report: (record: object) => void;
  holdMs?: number;
}) {
  const pgid = service.pgid;
  assert.ok(pgid);
  const flags = ["pause", "resume"] as const;
  let paused = false;
  const owned = () => {
    assert.equal(processText(pgid, "comm="), server);
    assert.equal(Number(processText(pgid, "pgid=")), pgid);
    assert.equal(loopbackPort(pgid), port);
  };
  const release = () => {
    if (!paused || !service.running) return;
    owned();
    process.kill(-pgid, "SIGCONT");
    paused = false;
  };
  return {
    async drive() {
      let pausedAt = 0;
      for (const [id, action] of flags.entries()) {
        const expected = JSON.stringify({ kind: "service-action", id, action });
        const emitted = () => caller.stdout.split("\n").includes(expected);
        await waitFor(
          () => emitted() || !caller.running || voided() || (paused && Date.now() - pausedAt > holdMs),
          signal,
        );
        if (!emitted() || voided()) {
          if (paused) {
            report({ kind: "service-action-released", reason: voided() ? "voided" : caller.running ? "hold-timeout" : "caller-gone", pgid });
            release();
          }
          return;
        }
        owned();
        if (action === "pause") {
          process.kill(-pgid, "SIGSTOP");
          paused = true;
          pausedAt = Date.now();
          await waitFor(() => processText(pgid, "state=").startsWith("T"), signal);
        } else {
          assert.ok(paused);
          process.kill(-pgid, "SIGCONT");
          paused = false;
          await waitFor(() => !processText(pgid, "state=").startsWith("T"), signal);
        }
        writeFileSync(join(root, `service-action-${id}.json`), JSON.stringify({ action }), {
          flag: "wx", mode: 0o600,
        });
        report({ kind: "service-action-confirmed", action, id, pgid, port, state: processText(pgid, "state=") });
      }
    },
    resumeForCleanup: release,
  };
}
