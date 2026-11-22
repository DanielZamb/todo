import type { ProfileId } from "@todo/domain";
import type { AuthorityOptions } from "../authority/model.ts";
import { auditReadRefusal, authorizationSpans } from "../authority/resolve.ts";
import { taskWriteAuthority } from "../authority/task-write.ts";
import { readStorePreviewImage, type Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

type Access = ReturnType<typeof taskWriteAuthority>;

/**
 * Who may preview a Move or Copy, decided in the live Store before any image is
 * taken. An authentication refusal is audited as the real call audits it; a
 * refusal of the rules happens in the preview and is discarded with it.
 * Source then destination, in the order of the real call.
 */
export function admitTransferPreview(
  store: Store,
  request: { readonly credential: string; readonly profile: ProfileId },
  destination: ProfileId,
  options: AuthorityOptions,
) {
  const time = (options.now ?? Date.now)();
  const spans = authorizationSpans(options.observe);
  const check = (reader: ReadLease) => {
    const authorize = (profile: ProfileId) =>
      taskWriteAuthority(
        reader,
        request.credential,
        profile,
        time,
        spans.collect,
      );
    const source = authorize(request.profile);
    return {
      source,
      destination:
        source.kind === "allowed" ? authorize(destination) : undefined,
    };
  };
  const cut = (() => {
    try {
      return readStorePreviewImage(
        store,
        check,
        ({ source, destination: other }) =>
          source.kind === "allowed" &&
          other?.kind !== "denied" &&
          other?.kind !== "profile_deleted",
      );
    } finally {
      spans.deliver();
    }
  })();
  const { source, destination: other } = cut.value.access;
  const refuse = (
    access: Extract<Access, { readonly kind: "denied" }>,
    profile: ProfileId,
  ) => {
    auditReadRefusal(
      store,
      { action: "authenticate", actor: access.actor, profile, time },
      access.refusal,
    );
    return access.refusal;
  };
  if (source.kind === "denied") return refuse(source, request.profile);
  if (source.kind !== "allowed") return source;
  if (other?.kind === "denied") return refuse(other, destination);
  if (other?.kind === "profile_deleted") return other;
  // An absent destination is a rule the preview reports, as the real call does.
  if (!cut.value.image)
    throw new Error("Authorized Transfer preview has no Store image");
  return { kind: "admitted", image: cut.value.image } as const;
}
