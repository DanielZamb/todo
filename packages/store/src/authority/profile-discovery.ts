import { readProfileList } from "../queries/list-profiles.ts";
import type { Store } from "../sqlite/store.ts";
import { discoveryRead } from "./discovery-read.ts";
import type { AuthObservation } from "./model.ts";

export function profileDiscovery(
  store: Store,
  now: () => number,
  observe?: (sample: AuthObservation) => void,
) {
  return (secret: string, includeProjects: boolean) => {
    const result = discoveryRead(store, now, observe, secret, (reader, scope) =>
      readProfileList(reader, scope, includeProjects),
    );
    return result.kind === "read"
      ? ({ kind: "listed", profiles: result.value } as const)
      : result;
  };
}
