import { it } from "@effect/vitest";
import { reservedPorts as rootReservedPorts } from "@todo/contract";
import {
  formatServerVersion,
  isManagedServiceLabel,
  ManagedServerOutput,
  ManagedServerRefusal,
  ManagedServerRefusalReason,
  ManagedServerStatus,
  parseServerVersion,
  reservedPorts,
} from "@todo/contract/lifecycle";
import { Schema } from "effect";
import { expect } from "vitest";

const decode = Schema.decodeUnknownSync(ManagedServerStatus);
const configuration = {
  executable: "/srv/todo/todo-server",
  database: "/srv/todo/todo.db",
  port: 4311,
};
const installed = {
  build: "abc123",
  contract: "7bb20faa",
  label: "com.todo.server",
  path: "/srv/todo/Library/LaunchAgents/com.todo.server.plist",
  installed: true,
  loaded: true,
  configuration,
};
const absent = {
  ...installed,
  installed: false,
  loaded: false,
  configuration: null,
};

it("decodes the status of an installed service and of an absent one, in c15's shape", () => {
  expect(decode(installed)).toEqual(installed);
  expect(decode(absent)).toEqual(absent);
  // Installed and loaded are independent: a plist can be on disk with the
  // service not loaded, and a loaded service can have lost its plist.
  expect(decode({ ...installed, loaded: false }).loaded).toBe(false);
});

it("refuses a status that contradicts itself or names something it should not", () => {
  const refused = (value: unknown) => () => decode(value);
  // The plist is on disk exactly when its configuration was read from it.
  expect(refused({ ...installed, configuration: null })).toThrow(
    "installed is true exactly when the configuration is present",
  );
  expect(refused({ ...absent, configuration })).toThrow(
    "installed is true exactly when the configuration is present",
  );
  // A port is 0 to 65535, an executable and a database are absolute.
  expect(
    refused({ ...installed, configuration: { ...configuration, port: 65536 } }),
  ).toThrow();
  expect(
    refused({ ...installed, configuration: { ...configuration, port: -1 } }),
  ).toThrow();
  expect(
    refused({
      ...installed,
      configuration: { ...configuration, executable: "todo-server" },
    }),
  ).toThrow();
  expect(
    refused({
      ...installed,
      configuration: { ...configuration, database: "todo.db" },
    }),
  ).toThrow();
  // Candidate 15's service is not one this server manages.
  expect(refused({ ...installed, label: "com.todo-cli.server" })).toThrow();
  expect(refused({ ...installed, build: "" })).toThrow();
  expect(
    decode({ ...installed, configuration: { ...configuration, port: 0 } })
      .configuration?.port,
  ).toBe(0);
});

it("accepts the managed label and its lower-case suffix and nothing else", () => {
  for (const label of [
    "com.todo.server",
    "com.todo.server.t1",
    "com.todo.server.app-2",
  ])
    expect(isManagedServiceLabel(label), label).toBe(true);
  for (const label of [
    "com.todo-cli.server",
    "com.todo.server.",
    "com.todo.server.T1",
    "com.todo.server.a.b",
    "com.todo.serverx",
    "xcom.todo.server",
    "com.todo.server\n",
    "",
  ])
    expect(isManagedServiceLabel(label), JSON.stringify(label)).toBe(false);
});

it("prints and reads the one-line identity `todo-server --version` gives", () => {
  const version = { build: "abc123", contract: "7bb20faa" };
  expect(formatServerVersion(version)).toBe(
    "todo-server build=abc123 contract=7bb20faa",
  );
  expect(parseServerVersion(`${formatServerVersion(version)}\n`)).toEqual(
    version,
  );
  expect(parseServerVersion(formatServerVersion(version))).toEqual(version);
  for (const text of [
    "",
    "todo-server build=abc123",
    "todo-server contract=7bb20faa build=abc123",
    "todo-server build=abc123 contract=7bb20faa extra",
    "todo-server build=abc123 contract=7bb20faa\n\n",
    "other build=abc123 contract=7bb20faa",
    " todo-server build=abc123 contract=7bb20faa",
  ])
    expect(parseServerVersion(text), JSON.stringify(text)).toBeNull();
});

it("exports reservedPorts [4310, 14310] from both @todo/contract and @todo/contract/lifecycle", () => {
  expect(reservedPorts).toEqual([4310, 14310]);
  expect(rootReservedPorts).toBe(reservedPorts);
});

it("decodes ManagedServerRefusal and ManagedServerOutput for status and ownership refusals only", () => {
  const decodeReason = Schema.decodeUnknownSync(ManagedServerRefusalReason);
  const decodeRefusal = Schema.decodeUnknownSync(ManagedServerRefusal);
  const decodeOutput = Schema.decodeUnknownSync(ManagedServerOutput);

  for (const reason of ["not_managed_label", "foreign_plist"] as const) {
    expect(decodeReason(reason)).toBe(reason);
    const refusal = { refused: reason };
    expect(decodeRefusal(refusal)).toEqual(refusal);
    expect(decodeOutput(refusal)).toEqual(refusal);
  }
  expect(decodeOutput(installed)).toEqual(installed);
  expect(decodeOutput(absent)).toEqual(absent);

  for (const bad of [
    {},
    { refused: "other" },
    { refused: "" },
    { refused: null },
    { refused: 1 },
    null,
    "not_managed_label",
  ]) {
    expect(() => decodeRefusal(bad)).toThrow();
    expect(() => decodeOutput(bad)).toThrow();
  }
});
