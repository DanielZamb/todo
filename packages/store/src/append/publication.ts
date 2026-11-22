import type { ProfileId } from "@todo/domain";
import type { AuthorityOptions } from "../authority/model.ts";
import { auditReadRefusal, authorizationSpans } from "../authority/resolve.ts";
import { taskWriteAuthority } from "../authority/task-write.ts";
import type { Store } from "../sqlite/store.ts";

export async function publishTaskCommit(
  store: Store,
  profile: ProfileId,
  generation: number,
  authority:
    | {
        readonly credential: string;
        readonly now: () => number;
        readonly observe: AuthorityOptions["observe"];
      }
    | undefined,
  wake: () => void | Promise<void>,
  secondProfile?: ProfileId,
) {
  let delivery: "delivered" | "failed";
  try {
    await wake();
    delivery = "delivered";
  } catch {
    delivery = "failed";
  }
  if (!authority) return { kind: "publish", delivery } as const;
  const authSpans = authorizationSpans(authority.observe);
  try {
    const time = authority.now();
    const { value, marker } = store.readCut((reader) => {
      const check = (id: ProfileId) =>
        taskWriteAuthority(
          reader,
          authority.credential,
          id,
          time,
          authSpans.collect,
        );
      const first = check(profile);
      return first.kind === "allowed" && secondProfile !== undefined
        ? { access: check(secondProfile), id: secondProfile }
        : { access: first, id: profile };
    });
    const { access, id } = value;
    if (access.kind === "denied") {
      auditReadRefusal(
        store,
        { action: "mutate", actor: access.actor, profile: id, time },
        access.refusal,
      );
      return access.refusal;
    }
    if (access.kind !== "allowed") return access;
    if (marker.generation !== generation)
      return {
        kind: "Refused",
        reason: "stale_generation",
        seq: null,
      } as const;
    return { kind: "publish", delivery } as const;
  } catch (cause) {
    return { kind: "Failed", stage: "write", cause } as const;
  } finally {
    authSpans.deliver();
  }
}
