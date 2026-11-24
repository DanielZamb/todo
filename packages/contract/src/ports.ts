/**
 * Ports reserved for candidate 15 (`4310` for the owner's running server,
 * `14310` for the isolated test harness). The rewrite never listens on or
 * installs a LaunchAgent for either port.
 */
export const reservedPorts = [4310, 14310] as const;
export type ReservedPort = (typeof reservedPorts)[number];
