// Minimal stand-ins for `@todo/contract/lifecycle` additions that land after PLATFORM Offer 1 (`P2 c4d38baf`).
// `ManagedServerStatus`, `ManagedServerConfiguration`, `ServerVersion`, `parseServerVersion`, `isManagedServiceLabel`,
// and `managedServiceLabel` already import directly from `@todo/contract/lifecycle`.

/** Replace with `import { reservedPorts } from "@todo/contract/lifecycle"` once PLATFORM Offer 1 lands. */
export const reservedPorts = [4310, 14310] as const;
