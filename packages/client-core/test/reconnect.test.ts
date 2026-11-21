import { expect, it } from "@effect/vitest";
import {
  destinationRaces,
  type ReconnectCheck,
  reconnectConfirmed,
  reconnectDestinationFenced,
  reconnectUnconfirmed,
  reconnectVariants,
} from "./reconnect-cases.ts";

const check: ReconnectCheck = (actual, expected, message) =>
  expect(actual, message).toEqual(expected);

it.each(reconnectVariants)(
  "transfers an acknowledged Intent on Reconnect with %s",
  (variant) => reconnectConfirmed(variant, check),
);
it("delivers an unconfirmed dispatch as unknown before old scope retirement", () =>
  reconnectUnconfirmed(check));
it.each(destinationRaces)("fences a pending Reconnect after %s", (variant) =>
  reconnectDestinationFenced(variant, check),
);
