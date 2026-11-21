import {
  type AuthorityOptions,
  createAuthority,
  initializeOwnerAndProfile,
  openStore,
  type StoreOptions,
} from "@todo/store";
import { Effect } from "effect";
import { listenForProvisioning } from "./listener.ts";

export function openAuthorityRuntime(
  storeOptions: StoreOptions,
  options: AuthorityOptions = {},
) {
  return Effect.gen(function* () {
    const store = yield* openStore(storeOptions);
    const provisioning = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          listenForProvisioning(store, (request) =>
            initializeOwnerAndProfile(store, request, options.now),
          ),
        catch: (cause) => cause,
      }),
      (listener) => Effect.promise(listener.close),
    );
    return { store, provisioning, authority: createAuthority(store, options) };
  });
}
