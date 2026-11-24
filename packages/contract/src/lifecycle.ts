import { Schema } from "effect";

export { type ReservedPort, reservedPorts } from "./ports.ts";

/**
 * The managed server: the LaunchAgent `todo-server install` writes, and what
 * `todo-server status`, `install` and `uninstall` print about it. These are the
 * words a caller (the `todo` CLI, the desktop app) shares with the server
 * binary; none of it is an HTTP route, so none of it is in the OpenAPI document.
 *
 * The label is `com.todo.server`, optionally followed by `.suffix` (lower-case
 * letters, digits and hyphens) for a copy that belongs to a test or to an app.
 * Candidate 15's `com.todo-cli.server` is never a managed label here.
 */
export const managedServiceLabel = "com.todo.server";
export const managedServiceLabelPattern =
  /^com\.todo\.server(?:\.[a-z0-9-]+)?$/u;
export const isManagedServiceLabel = (label: string) =>
  managedServiceLabelPattern.test(label);

const AbsolutePath = Schema.String.check(Schema.isPattern(/^\//u));
const Port = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(65535),
);

/** What the installed LaunchAgent will run: its program, its database and its port (0 asks the kernel). */
export const ManagedServerConfiguration = Schema.Struct({
  executable: AbsolutePath,
  database: AbsolutePath,
  port: Port,
});
export type ManagedServerConfiguration = typeof ManagedServerConfiguration.Type;

/**
 * One line of JSON on stdout, in this key order. `installed` says the plist is
 * on disk and `loaded` says launchd knows the service; they are independent.
 * `configuration` is read from the plist, so it is null exactly when the plist
 * is absent. `build` and `contract` are the identity of the binary that
 * answered, not of the one installed.
 */
export const ManagedServerStatus = Schema.Struct({
  build: Schema.NonEmptyString,
  contract: Schema.NonEmptyString,
  label: Schema.String.check(Schema.isPattern(managedServiceLabelPattern)),
  path: AbsolutePath,
  installed: Schema.Boolean,
  loaded: Schema.Boolean,
  configuration: Schema.NullOr(ManagedServerConfiguration),
}).check(
  Schema.makeFilter(
    ({ installed, configuration }) =>
      installed === (configuration !== null) ||
      "installed is true exactly when the configuration is present",
  ),
);
export type ManagedServerStatus = typeof ManagedServerStatus.Type;

/**
 * Typed stdout refusals for managed LaunchAgent lifecycle verbs when a foreign
 * label or foreign plist is encountered so callers never touch c15 state.
 */
export const ManagedServerRefusalReason = Schema.Literals([
  "not_managed_label",
  "foreign_plist",
]);
export type ManagedServerRefusalReason = typeof ManagedServerRefusalReason.Type;

export const ManagedServerRefusal = Schema.Struct({
  refused: ManagedServerRefusalReason,
});
export type ManagedServerRefusal = typeof ManagedServerRefusal.Type;

export const ManagedServerOutput = Schema.Union([
  ManagedServerStatus,
  ManagedServerRefusal,
]);
export type ManagedServerOutput = typeof ManagedServerOutput.Type;

/** The identity `todo-server --version` prints. */
export const ServerVersion = Schema.Struct({
  build: Schema.NonEmptyString,
  contract: Schema.NonEmptyString,
});
export type ServerVersion = typeof ServerVersion.Type;

export const formatServerVersion = ({ build, contract }: ServerVersion) =>
  `todo-server build=${build} contract=${contract}`;

const versionLine = /^todo-server build=(\S+) contract=(\S+)\n?$/u;

/** The two identifiers of a `--version` line, or null for any other text. */
export function parseServerVersion(text: string): ServerVersion | null {
  const match = versionLine.exec(text);
  return match?.[1] === undefined || match[2] === undefined
    ? null
    : { build: match[1], contract: match[2] };
}
