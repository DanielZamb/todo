import type { ProfileId } from "@todo/domain";
import type { ReadLease } from "../sqlite/transactions.ts";
import type { FeedPosition } from "./position.ts";
import { type FeedScan, scanCommitted } from "./scan.ts";

export type FeedBatch =
  | ({ readonly kind: "batch"; readonly position: FeedPosition } & FeedScan)
  | { readonly kind: "profile_absent"; readonly scannedThrough: number }
  | {
      readonly kind: "reload";
      readonly position: FeedPosition;
      readonly scope: "present" | "absent" | "deleted";
    }
  | {
      readonly kind: "scope_gone";
      readonly legacy:
        | ({ readonly kind: "terminal"; readonly through: number } & FeedScan)
        | { readonly kind: "end" };
    };

export type FeedRange = {
  readonly after: number;
  readonly publicGeneration: string;
};

type FeedScope =
  | { readonly kind: "present" | "absent" }
  | { readonly kind: "deleted"; readonly seq: number };

export function readFeedBatch(
  lease: ReadLease,
  profile: ProfileId,
  scope: FeedScope,
  position: FeedPosition,
  { after, publicGeneration }: FeedRange,
): FeedBatch {
  if (!Number.isSafeInteger(after) || after < 0)
    throw new RangeError("Invalid feed scan position");
  if (position.through.generation !== publicGeneration)
    return { kind: "reload", scope: scope.kind, position };
  if (scope.kind === "deleted")
    return {
      kind: "scope_gone",
      legacy:
        after >= scope.seq
          ? { kind: "end" }
          : {
              kind: "terminal",
              through: scope.seq,
              ...scanCommitted(lease, profile, after, scope.seq),
            },
    };
  if (scope.kind === "absent")
    return {
      kind: "profile_absent",
      scannedThrough: Math.max(after, position.legacy.seq),
    };
  return {
    kind: "batch",
    position,
    ...scanCommitted(lease, profile, after, position.legacy.seq),
  };
}
