import type { Health } from "@todo/contract";
import type { RouteFailure } from "./route-probe.ts";
import type { RouteMemory } from "./route-types.ts";

// Another network can give a LAN address to a stranger, and the credential would go there. So an address that proves
// nothing must repeat what a route with a certificate said about the host. This catches an accident: a server of
// somebody who wants the credential can repeat it too.

/** What a proving route said becomes what the others must repeat. A server without a name leaves the old one. */
export const confirm = (
  kept: RouteMemory,
  { build, host_id }: Health,
): RouteMemory => ({
  ...kept,
  confirmed_host_id: host_id ?? kept.confirmed_host_id,
  confirmed_build: build,
});

/** Whether this answer names the confirmed host. Only a server without a name is known by its build. */
export const isConfirmed = (
  { confirmed_host_id, confirmed_build }: RouteMemory,
  { build, host_id }: Health,
) =>
  host_id === undefined
    ? build === confirmed_build
    : host_id === confirmed_host_id;

export function unconfirmed(
  { confirmed_host_id, confirmed_build }: RouteMemory,
  { host_id }: Health,
): RouteFailure {
  if (confirmed_build === null && confirmed_host_id === null)
    return {
      code: "unconfirmed",
      message:
        "This address cannot prove which host answers, and no HTTPS route has confirmed the host yet, so nothing was sent to it. Reach the host once over its HTTPS route.",
    };
  if (host_id === undefined)
    return {
      code: "different_server",
      message:
        "A Todo server answered with another build than the one confirmed over HTTPS, so it can be another host. Reach the host once over its HTTPS route to confirm a new build.",
    };
  if (confirmed_host_id === null)
    return {
      code: "unconfirmed",
      message:
        "This address cannot prove which host answers, and only the build of the host is confirmed, not its host id. Reach the host once over its HTTPS route.",
    };
  return {
    code: "different_server",
    message:
      "A Todo server answered with another host id than the one confirmed over HTTPS, so it is another host or another database. Reach the host once over its HTTPS route to confirm a new one.",
  };
}

export const impostor: RouteFailure = {
  code: "different_server",
  message:
    "The server at this address refused a credential that the host accepts over HTTPS, so it is another host.",
};
