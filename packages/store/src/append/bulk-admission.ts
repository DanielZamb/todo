import type { AuthorityOptions, ProfileAccess } from "../authority/model.ts";
import { refused } from "../authority/model.ts";
import { auditReadRefusal, authorizationSpans } from "../authority/resolve.ts";
import { taskWriteAuthority } from "../authority/task-write.ts";
import { readStorePreviewImage, type Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

export function admitBulkWrite(
  store: Store,
  request: ProfileAccess,
  preview: boolean,
  options: AuthorityOptions,
) {
  const time = (options.now ?? Date.now)();
  const spans = authorizationSpans(options.observe);
  const check = (reader: ReadLease) =>
    taskWriteAuthority(
      reader,
      request.credential,
      request.profile,
      time,
      spans.collect,
    );
  const cut = (() => {
    try {
      return preview
        ? readStorePreviewImage(
            store,
            check,
            (result) => result.kind === "allowed",
          )
        : store.readCut((reader) => ({
            access: check(reader),
            image: undefined,
          }));
    } finally {
      spans.deliver();
    }
  })();
  const { access, image } = cut.value;
  if (access.kind === "denied") {
    auditReadRefusal(
      store,
      {
        action: "authenticate",
        actor: access.actor,
        profile: request.profile,
        time,
      },
      access.refusal,
    );
    return access.refusal;
  }
  if (access.kind === "profile_deleted") {
    auditReadRefusal(
      store,
      {
        action: "authenticate",
        actor: access.actor,
        profile: request.profile,
        time,
      },
      refused("profile_deleted"),
    );
    return { kind: "profile_deleted" } as const;
  }
  return {
    ...access,
    generation: cut.marker.generation,
    image,
  };
}
