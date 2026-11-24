import { readFileSync } from "node:fs";
import { configDefaults, defineConfig } from "vitest/config";

// P1 13717444: two projects, so that most test runs need no lease.
//  - port-free: every test file except the leased ones, with the port trap installed (test/support/port-trap.ts). The trap throws,
//    naming the file, on any attempt to bind 4310 or 14310 or to start the isolation controls, so a file in this project cannot take
//    the 14310 lease's port whatever it imports. `pnpm test:port-free` runs only this project, and needs no lease.
//  - leased: the test files that reach harness/src/isolation.ts#proveIsolation or #prepareIsolation, which run the isolation
//    controls that listen on 14310. The list is generated (bun harness/scripts/port-free-leased.ts --write), and
//    test/port-free-membership.test.ts fails when it is stale. These run only under the 14310 lease.
// `pnpm test` (and so `pnpm check`) runs both projects, as before.
const leased = Object.keys(
  (
    JSON.parse(
      readFileSync(
        new URL("./test/support/leased.json", import.meta.url),
        "utf8",
      ),
    ) as { leased: Record<string, string> }
  ).leased,
);

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "port-free",
          include: ["test/**/*.test.ts"],
          exclude: [...configDefaults.exclude, ...leased],
          setupFiles: ["./test/support/port-trap-setup.ts"],
        },
      },
      { test: { name: "leased", include: leased } },
    ],
  },
});
