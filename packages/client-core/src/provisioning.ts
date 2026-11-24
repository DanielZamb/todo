import {
  type ProvisioningInit,
  ProvisioningReply,
  type ProvisioningReset,
} from "@todo/contract/provisioning";
import { localDiscovery } from "./discovery.ts";
import {
  authRequired,
  invalidArgs,
  invalidResponse,
  runtimeFailure,
} from "./failures.ts";
import { type LocalClientOptions, localSocket } from "./local-socket.ts";
import type { RequestOptions } from "./observation.ts";

function provisioningRefusal(
  reply: Extract<ProvisioningReply, { readonly kind: "refused" }>,
): never {
  switch (reply.code) {
    case "invalid_profile":
      throw invalidArgs(
        reply.reason === "empty"
          ? "--profile must name a Profile"
          : "Profile names have at most 200 characters.",
      );
    case "invalid_passphrase":
    case "owner_exists":
    case "owner_missing":
      throw authRequired();
    case "invalid_request":
      throw invalidResponse(
        "The Todo server refused a malformed provisioning request.",
      );
    case "storage_failed":
      throw runtimeFailure(
        "runtime",
        "The Todo server could not store the provisioning change.",
      );
    case "busy":
      throw runtimeFailure(
        "runtime",
        "Another Todo provisioning request is in progress.",
      );
  }
}

export function createLocalClient(options: LocalClientOptions) {
  const request = localSocket(options);
  return {
    ...localDiscovery(request, options),
    async initialize(
      { profile, passphrase }: Omit<ProvisioningInit, "kind">,
      requestOptions: RequestOptions = {},
    ) {
      if (profile === "") throw invalidArgs("--profile must name a Profile");
      const reply = await request(
        {
          kind: "init",
          profile,
          ...(passphrase === undefined ? {} : { passphrase }),
        },
        ProvisioningReply,
        requestOptions,
      );
      if (reply.kind === "initialized") return reply;
      if (reply.kind !== "refused")
        throw invalidResponse("The Todo provisioning reply is malformed.");
      provisioningRefusal(reply);
    },
    async resetPassphrase(
      { passphrase }: Omit<ProvisioningReset, "kind">,
      requestOptions: RequestOptions = {},
    ) {
      const reply = await request(
        { kind: "reset-passphrase", passphrase },
        ProvisioningReply,
        requestOptions,
      );
      if (reply.kind === "passphrase_reset") return reply;
      if (reply.kind !== "refused")
        throw invalidResponse("The Todo provisioning reply is malformed.");
      provisioningRefusal(reply);
    },
  };
}
