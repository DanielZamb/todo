import { it } from "@effect/vitest";
import {
  desktopFailure,
  desktopReconnect,
  desktopScope,
  lateSignOut,
  retrySignOut,
} from "./auth-session-cases.ts";
import {
  taskIntentOrder,
  taskIntentRefusal,
  taskIntentScope,
} from "./task-intent-cases.ts";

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
it("retains the Session and Profile on a failed sign-out", retrySignOut);
it("ignores a sign-out reply after a Profile switch", lateSignOut);
it("keeps a response-first Intent pending until the Patch", () =>
  taskIntentOrder("response-first"));
it("renders a Patch-first cut while the Intent is pending", () =>
  taskIntentOrder("patch-first"));
it("preserves the cut on a readable Conflict", () =>
  taskIntentRefusal("conflict"));
it("preserves the cut when an edit is rejected", () =>
  taskIntentRefusal("invalid"));
it("recovers a lost edit reply through one scoped History read", () =>
  taskIntentRefusal("lost"));
it("fences stale Profile and removed Task handlers", taskIntentScope);
