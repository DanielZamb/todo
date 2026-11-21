import assert from "node:assert/strict";
import {
  destinationRaces,
  reconnectConfirmed,
  reconnectDestinationFenced,
  reconnectUnconfirmed,
  reconnectVariants,
} from "../../../packages/client-core/test/reconnect-cases.ts";
import {
  desktopFailure,
  desktopReconnect,
  desktopScope,
  lateSignOut,
  retrySignOut,
} from "./auth-session-cases.ts";
import { attributionWitness } from "./keychain-attribution-cases.ts";
import {
  taskIntentOrder,
  taskIntentRefusal,
  taskIntentScope,
} from "./task-intent-cases.ts";

const requested = process.argv[2];
switch (requested) {
  case "response-first":
  case "patch-first":
    await taskIntentOrder(requested);
    break;
  case "conflict":
  case "invalid":
  case "lost":
    await taskIntentRefusal(requested);
    break;
  case "task-scope":
    await taskIntentScope();
    break;
  case "keychain-attribution":
    attributionWitness();
    break;
  case "retry-sign-out":
    await retrySignOut();
    break;
  case "late-sign-out":
    await lateSignOut();
    break;
  case "scope":
    await desktopScope();
    break;
  case "failure":
    await desktopFailure();
    break;
  case "reconnect":
    await desktopReconnect();
    break;
  case "unconfirmed":
    await reconnectUnconfirmed(assert.deepEqual);
    break;
  default: {
    const race = destinationRaces.find((name) => name === requested);
    if (race) {
      await reconnectDestinationFenced(race, assert.deepEqual);
      break;
    }
    const variant = reconnectVariants.find((name) => name === requested);
    assert.ok(variant, "Unknown caller.");
    await reconnectConfirmed(variant, assert.deepEqual);
  }
}
process.stdout.write(
  `${JSON.stringify({ kind: "literal-caller-passed", requested })}\n`,
);
