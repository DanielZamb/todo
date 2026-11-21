import { execFileSync, spawnSync } from "node:child_process";
import { requireSupervisorPort } from "../listener.ts";
import { countGroupMembers } from "../process-group.ts";

export function processText(pid: number, fields: string) {
  return execFileSync("/bin/ps", ["-p", String(pid), "-o", fields], {
    encoding: "utf8",
    timeout: 1500,
  }).trim();
}

export function requireEmptyGroup(pgid: number) {
  const ps = execFileSync("/bin/ps", ["-ax", "-o", "pgid=,state="], {
    encoding: "utf8",
    timeout: 1500,
  });
  const { remaining, unreaped } = countGroupMembers(ps, pgid);
  if (remaining + unreaped !== 0)
    throw new Error(
      `Owned group ${pgid} still has ${remaining + unreaped} members`,
    );
  return { pgid, remaining, unreaped };
}

export function requireReleasedListener(port: number) {
  requireSupervisorPort(port);
  const probe = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"],
    { encoding: "utf8", timeout: 1500 },
  );
  if (probe.status !== 1 || probe.stderr || probe.stdout)
    throw new Error(`Could not confirm listener ${port} was released`);
}
