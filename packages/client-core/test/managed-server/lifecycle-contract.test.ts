import { expect, it } from "@effect/vitest";
import {
  formatServerVersion,
  isManagedServiceLabel,
  ManagedServerConfiguration,
  ManagedServerOutput,
  ManagedServerRefusal,
  ManagedServerStatus,
  managedServiceLabel,
  parseServerVersion,
  reservedPorts,
} from "@todo/contract/lifecycle";
import { Schema } from "effect";

it("uses @todo/contract/lifecycle directly for labels, ports, status, and stdout refusals", () => {
  expect(managedServiceLabel).toBe("com.todo.server");
  expect(isManagedServiceLabel("com.todo.server")).toBe(true);
  expect(isManagedServiceLabel("com.todo-cli.server")).toBe(false);
  expect(reservedPorts).toEqual([4310, 14310]);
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
  expect(
    Schema.is(ManagedServerRefusal)({ refused: "not_managed_label" }),
  ).toBe(true);
  expect(Schema.is(ManagedServerRefusal)({ refused: "foreign_plist" })).toBe(
    true,
  );
  expect(Schema.is(ManagedServerOutput)({ refused: "foreign_plist" })).toBe(
    true,
  );
});
