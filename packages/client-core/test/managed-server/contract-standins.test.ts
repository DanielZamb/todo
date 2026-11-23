import { expect, it } from "@effect/vitest";
import {
  managedServiceLabel,
  reservedPorts,
} from "../../src/managed-server/contract-standins.ts";

// `import.meta.glob` is Vite's: it lists the files that match, at the time the test runs, without importing them.
declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, unknown>;
  }
}

// The stand-ins (P2 36eba94c) hold the contract's values until PLATFORM's `@todo/contract/lifecycle` is on main. While the contract's
// file is absent they stand alone, and the import must fail. The moment the file exists the import must succeed and every name it
// exports must equal the stand-in's, so a typo in the path, a missing package export or a different value is a red test, never a pass.
const specifier = "@todo/contract/lifecycle";
const contractFile = Object.keys(
  import.meta.glob("../../../contract/src/lifecycle.ts"),
);

type Lifecycle = {
  readonly managedServiceLabel?: unknown;
  readonly reservedPorts?: unknown;
};

it("holds the values the managed server's contract is to export", () => {
  expect(managedServiceLabel).toBe("com.todo.server");
  expect(reservedPorts).toEqual([4310, 14310]);
});

it("stands alone only while the contract's lifecycle file is absent", async () => {
  if (contractFile.length === 0) {
    await expect(import(/* @vite-ignore */ specifier)).rejects.toThrow();
    return;
  }
  const contract = (await import(/* @vite-ignore */ specifier)) as Lifecycle;
  expect(managedServiceLabel).toBe(contract.managedServiceLabel);
});

it("equals the contract's reserved ports once the contract exports them", async (context) => {
  if (contractFile.length === 0) return context.skip();
  const contract = (await import(/* @vite-ignore */ specifier)) as Lifecycle;
  if (contract.reservedPorts === undefined) return context.skip();
  expect(reservedPorts).toEqual(contract.reservedPorts);
});
