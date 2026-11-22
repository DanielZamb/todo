import type { ProfileId } from "@todo/domain";
import type { Actor } from "../authority/actor.ts";
import type { AuthorityOptions, ProfileAccess } from "../authority/model.ts";
import { authorizationSpans } from "../authority/resolve.ts";
import { authorizeTaskWriter } from "../authority/task-write.ts";
import { generationOf } from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { WriteLease } from "../sqlite/transactions.ts";

export type ImportActor = {
  readonly actor: Actor;
  readonly profile: ProfileId;
};

export function withImportWriter<A>(
  store: Store,
  request: ProfileAccess,
  generation: number,
  options: AuthorityOptions,
  mutate: (
    writer: WriteLease,
    actor: ImportActor,
  ) => A & (A extends PromiseLike<unknown> ? never : unknown),
) {
  const spans = authorizationSpans(options.observe);
  try {
    return withWriter(store, (writer) => {
      const access = authorizeTaskWriter(
        writer,
        request.credential,
        request.profile,
        (options.now ?? Date.now)(),
        spans.collect,
      );
      if (access.kind !== "allowed") return access;
      if (generationOf(writer) !== generation)
        return { kind: "stale_generation" } as const;
      return mutate(writer, access);
    });
  } finally {
    spans.deliver();
  }
}
