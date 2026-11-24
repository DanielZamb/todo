import { expect, it } from "@effect/vitest";
import {
  formatServerVersion,
  isManagedServiceLabel,
  ManagedServerConfiguration,
  ManagedServerStatus,
  managedServiceLabel,
  parseServerVersion,
} from "@todo/contract/lifecycle";
import { Schema } from "effect";
import { reservedPorts } from "../../src/managed-server/contract-standins.ts";

// `@todo/contract/lifecycle` is live on this branch; only `reservedPorts` stays as a one-line stand-in until PLATFORM Offer 1 (`P2 c4d38baf`).
it("uses @todo/contract/lifecycle directly and reserves candidate 15's ports", () => {
  expect(managedServiceLabel).toBe("com.todo.server");
  expect(isManagedServiceLabel("com.todo.server")).toBe(true);
  expect(isManagedServiceLabel("com.todo-cli.server")).toBe(false);
  expect(
    parseServerVersion(formatServerVersion({ build: "b1", contract: "c1" })),
  ).toEqual({
    build: "b1",
    contract: "c1",
  });
  expect(
    Schema.is(ManagedServerConfiguration)({
      executable: "/scratch/bin/todo-server",
      database: "/scratch/todo.db",
      port: 4311,
    }),
  ).toBe(true);
  expect(
    Schema.is(ManagedServerStatus)({
      build: "b1",
      contract: "c1",
      label: "com.todo.server",
      path: "/scratch/Library/LaunchAgents/com.todo.server.plist",
      installed: false,
      loaded: false,
      configuration: null,
    }),
  ).toBe(true);
  expect(reservedPorts).toEqual([4310, 14310]);
});
