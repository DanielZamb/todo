import type { ProvisioningEndpoint } from "@todo/contract/provisioning";
import {
  type AuthorityOptions,
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  type Store,
  type StoreOptions,
} from "@todo/store";
import { Effect } from "effect";
import { listenForProvisioning } from "./listener.ts";

export function openProvisioning(
  store: Store,
  now?: AuthorityOptions["now"],
  endpoint?: () => Promise<ProvisioningEndpoint | undefined>,
  afterInitialized?: () => void,
) {
  return Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        listenForProvisioning(
          store,
          async (request) => {
            const result = await initializeOwnerAndProfile(store, request, now);
            if (result.kind === "initialized") afterInitialized?.();
            return result;
          },
          endpoint,
        ),
      catch: (cause) => cause,
    }),
    (listener) => Effect.promise(listener.close),
  );
}

export function openAuthorityRuntime(
  storeOptions: StoreOptions,
  options: AuthorityOptions = {},
) {
  return Effect.gen(function* () {
    const store = yield* openStore(storeOptions);
    const provisioning = yield* openProvisioning(store, options.now);
    return { store, provisioning, authority: createAuthority(store, options) };
  });
}
