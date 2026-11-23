// Stand-ins for what `@todo/contract/lifecycle` will export once PLATFORM's lifecycle work (M6-7 part c and its follow-up) is on main.
// Each line below is to be REPLACED by the import from the contract, so the swap is one line per name; `contract-standins.test.ts`
// pins each value to the contract's the day that import resolves, and fails loudly if they differ.

/** Replace with `import { managedServiceLabel } from "@todo/contract/lifecycle"`. */
export const managedServiceLabel = "com.todo.server";

/** Replace with `import { reservedPorts } from "@todo/contract/lifecycle"` (re-exported from `@todo/contract`): candidate 15's two ports. */
export const reservedPorts = [4310, 14310] as const;
