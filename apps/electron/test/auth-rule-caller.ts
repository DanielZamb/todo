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
} from "./auth-session-cases.ts";

const requested = process.argv[2];
switch (requested) {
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
