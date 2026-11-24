import { rmSync } from "node:fs";
import { Effect } from "effect";
import { io } from "./failure.ts";
import type { Service } from "./service.ts";
import { installed, loaded, status } from "./status.ts";
import { stop } from "./stop.ts";

/**
 * Stops the service if launchd has it, removes the plist and reports the status.
 * The database and the logs stay where they are.
 */
export const uninstall = (service: Service) =>
  Effect.gen(function* () {
    yield* io(() => installed(service));
    if (yield* loaded(service)) yield* stop(service);
    yield* io(() => rmSync(service.path, { force: true }));
    return yield* status(service);
  });
