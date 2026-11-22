import { readTaskLookup } from "../queries/lookup-tasks.ts";
import type { Store } from "../sqlite/store.ts";
import { discoveryRead } from "./discovery-read.ts";
import type { AuthObservation } from "./model.ts";

/** Tasks whose id starts with the prefix, in the Profiles the credential may read. */
export function taskLookup(
  store: Store,
  now: () => number,
  observe?: (sample: AuthObservation) => void,
) {
  return (secret: string, prefix: string) => {
    const result = discoveryRead(store, now, observe, secret, (reader, scope) =>
      readTaskLookup(reader, scope, prefix),
    );
    return result.kind === "read"
      ? ({ kind: "found", matches: result.value } as const)
      : result;
  };
}
