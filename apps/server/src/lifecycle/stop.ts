import { Effect, Schedule } from "effect";
import { checked } from "./launchctl.ts";
import type { Service } from "./service.ts";
import { loaded } from "./status.ts";

/** Boots the service out and waits (50 looks, 100 ms apart) until launchd no longer has it. */
export const stop = (service: Service) =>
  checked(service.run, ["bootout", service.target]).pipe(
    Effect.andThen(
      loaded(service).pipe(
        Effect.flatMap((active) =>
          active
            ? Effect.fail(new Error("LaunchAgent is still stopping"))
            : Effect.void,
        ),
        Effect.retry({ times: 50, schedule: Schedule.spaced(100) }),
      ),
    ),
  );
