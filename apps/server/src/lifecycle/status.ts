import { lstatSync, readFileSync } from "node:fs";
import type { ManagedServerStatus } from "@todo/contract/lifecycle";
import { Effect } from "effect";
import { readConfiguration } from "./configuration.ts";
import { io, Refused } from "./failure.ts";
import { labelLine } from "./plist.ts";
import type { Service } from "./service.ts";

/**
 * Whether the plist is on disk. A file at the plist's path that is not a plain
 * file carrying this label is somebody else's and is refused, never touched:
 * every verb asks this before it writes, boots out or removes anything.
 */
export function installed(service: Service): boolean {
  const stat = lstatSync(service.path, { throwIfNoEntry: false });
  if (stat === undefined) return false;
  if (
    !stat.isFile() ||
    !readFileSync(service.path, "utf8").includes(labelLine(service.label))
  )
    throw new Refused(
      `Refusing to manage a foreign plist at ${service.path}`,
      "foreign_plist",
    );
  return true;
}

/**
 * Whether launchd knows the service. A service it has never heard of (code 113
 * with its message) is not loaded; any other failure is an error, not "no".
 */
export const loaded = (service: Service) =>
  Effect.gen(function* () {
    const result = yield* service.run(["print", service.target]);
    if (result.code === 0) return true;
    if (result.code === 113 && result.stderr.includes("Could not find service"))
      return false;
    return yield* Effect.fail(
      new Error(`launchctl print failed (${result.code}): ${result.stderr}`),
    );
  });

/** The service as it is now: the plist on disk and the service in launchd, independently. */
export const status = (service: Service) =>
  Effect.gen(function* () {
    const present = yield* io(() => installed(service));
    const result: ManagedServerStatus = {
      build: service.build,
      contract: service.contract,
      label: service.label,
      path: service.path,
      installed: present,
      loaded: yield* loaded(service),
      configuration: present
        ? yield* io(() => readConfiguration(service.path))
        : null,
    };
    return result;
  });
