import { expect, it } from "@effect/vitest";
import { controlledHostPolicy } from "./electron-host-fixture.ts";

it("cancels before forwarding a foreign request and keeps the system clipboard unavailable", async () => {
  expect(await controlledHostPolicy()).toEqual({
    denied: 11,
    forwardedHostRequests: 1,
    permissionChecks: [false, false, false, false],
    permissionRequests: [false, false, false, false],
    systemClipboardCalls: 0,
  });
});
