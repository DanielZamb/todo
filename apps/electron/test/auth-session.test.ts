import { it } from "@effect/vitest";
import {
  desktopFailure,
  desktopReconnect,
  desktopScope,
} from "./auth-session-cases.ts";

it(
  "uses the authorized directory and retires Profile scope immediately",
  desktopScope,
);
it(
  "clears a rejected credential and preserves it when the directory is interrupted",
  desktopFailure,
);
it(
  "rereads the endpoint and recovers through History after an unconfirmed write",
  desktopReconnect,
);
