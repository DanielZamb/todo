import {
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { ManagedServerConfiguration } from "@todo/contract/lifecycle";
import { engineSidecarName } from "@todo/store";
import { Effect, Schedule } from "effect";
import { isAllowedPort } from "../config.ts";
import { io, Refused } from "./failure.ts";
import { plistText } from "./plist.ts";
import type { Service } from "./service.ts";
import { installed, loaded, status } from "./status.ts";
import { stop } from "./stop.ts";

// A service whose program cannot find its SQLite Engine dies at start and
// launchd would restart it for ever: refuse before anything is written.
function requireSidecar(executable: string) {
  const sidecar = join(dirname(executable), engineSidecarName);
  if (!statSync(sidecar, { throwIfNoEntry: false })?.isFile())
    throw new Refused(
      `Refusing to install: ${engineSidecarName} must be a file beside ${executable}`,
    );
}

// The plist is written whole beside its name and renamed into place, so a
// reader never sees half of one.
function writePlist(service: Service, config: ManagedServerConfiguration) {
  mkdirSync(service.directory, { recursive: true, mode: 0o700 });
  mkdirSync(service.logs, { recursive: true, mode: 0o700 });
  const temporary = `${service.path}.${crypto.randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, plistText(service, config), {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(temporary, service.path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

// launchd answers 5 while a service it is still tearing down is being
// replaced: look again (50 looks, 100 ms apart) before giving up.
const bootstrap = (service: Service) =>
  // Suspended, so each look is a new launchctl call whatever the runner is.
  Effect.suspend(() =>
    service.run(["bootstrap", service.domain, service.path]),
  ).pipe(
    Effect.flatMap((result) =>
      result.code === 0 ? Effect.void : Effect.fail(result),
    ),
    Effect.retry({
      times: 50,
      schedule: Schedule.spaced(100),
      while: (result) => !(result instanceof Error) && result.code === 5,
    }),
    Effect.mapError((result) =>
      result instanceof Error
        ? result
        : new Error(
            `launchctl bootstrap failed (${result.code}): ${result.stderr}`,
          ),
    ),
  );

/**
 * Installs the service, or replaces it with this configuration: write the
 * plist, boot out a service that is loaded, bootstrap the new one, and report
 * the status. Nothing is written for input that cannot work, for a plist that
 * is not ours, or for a program with no Engine beside it.
 */
export const install = (service: Service, config: ManagedServerConfiguration) =>
  Effect.gen(function* () {
    if (
      !isAbsolute(config.executable) ||
      !isAbsolute(config.database) ||
      !isAllowedPort(config.port)
    )
      return yield* Effect.fail(
        new Refused(
          "Install requires absolute executable and database paths and a valid port",
        ),
      );
    yield* io(() => installed(service));
    yield* io(() => requireSidecar(config.executable));
    yield* io(() => writePlist(service, config));
    if (yield* loaded(service)) yield* stop(service);
    yield* bootstrap(service);
    return yield* status(service);
  });
