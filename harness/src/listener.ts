import { spawnSync } from "node:child_process";

export function requireSupervisorPort(port: number) {
  if (port === 4310 || port === 14310)
    throw new Error(`Supervisor refused reserved port ${port}`);
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error("Supervisor expected a valid TCP port");
  return port;
}

export function loopbackPort(pgid: number) {
  const result = spawnSync(
    "/usr/sbin/lsof",
    ["-nP", "-a", "-p", String(pgid), "-iTCP", "-sTCP:LISTEN", "-Fn"],
    { encoding: "utf8", timeout: 1000 },
  );
  if (result.status === 1 && result.stderr.trim() === "") return undefined;
  if (result.status !== 0)
    throw new Error(
      `Cannot inspect listeners for ${pgid}: ${result.error ?? result.stderr}`,
    );
  const addresses = result.stdout
    .split("\n")
    .filter((line) => line.startsWith("n"));
  const match = addresses[0]?.match(/^n127\.0\.0\.1:(\d+)$/);
  if (addresses.length !== 1 || !match)
    throw new Error(`Expected one IPv4 loopback listener for ${pgid}`);
  return requireSupervisorPort(Number(match[1]));
}
