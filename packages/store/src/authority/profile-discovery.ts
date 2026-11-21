import { readProfileList } from "../queries/list-profiles.ts";
import type { Store } from "../sqlite/store.ts";
import type { AuthObservation } from "./model.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "./resolve.ts";

export function profileDiscovery(
  store: Store,
  now: () => number,
  observe?: (sample: AuthObservation) => void,
) {
  return (secret: string, includeProjects: boolean) => {
    const time = now();
    const spans = authorizationSpans(observe);
    try {
      const { value } = store.readCut((reader) => {
        const authority = resolveAuthority(
          reader,
          { kind: "secret", secret },
          { kind: "discovery" },
          time,
          spans.collect,
        );
        if (authority.kind === "denied") return authority;
        return {
          kind: "listed",
          profiles: readProfileList(
            reader,
            authority.credential.profile,
            includeProjects,
          ),
        } as const;
      });
      if (value.kind === "listed") return value;
      const { actor, refusal } = value;
      auditReadRefusal(
        store,
        { action: "read", actor, profile: null, time },
        refusal,
      );
      return refusal;
    } finally {
      spans.deliver();
    }
  };
}
