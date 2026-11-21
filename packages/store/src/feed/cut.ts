import type {
  DependencyEdge,
  Profile,
  Project,
  Series,
  Tag,
  Task,
} from "@todo/domain";
import { readDependencies } from "../projection/dependencies.ts";
import { readProjects, readTags } from "../projection/task-definitions.ts";
import { readProfileTasks } from "../projection/tasks.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import type { FeedPosition } from "./position.ts";
import { readLiveSeries } from "./series.ts";

export type FeedCut =
  | {
      readonly kind: "cut";
      readonly position: FeedPosition;
      readonly facts: FeedFacts;
    }
  | { readonly kind: "profile_absent" }
  | { readonly kind: "scope_gone" };

type FeedFacts = {
  readonly profile: Profile;
  readonly tasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly tags: readonly Tag[];
  readonly dependencies: readonly DependencyEdge[];
  readonly series: readonly Pick<Series, "id" | "recurrence">[];
};

export function readProfileFacts(
  lease: ReadLease,
  profile: Profile,
): FeedFacts {
  return lease.measureRead(
    {
      stage: "database",
      metadata: { operation: "stream", statement: "store.read" },
    },
    () => ({
      profile,
      tasks: readProfileTasks(lease, profile.id),
      projects: readProjects(lease, profile.id),
      tags: readTags(lease, profile.id),
      dependencies: readDependencies(lease, profile.id),
      series: readLiveSeries(lease, profile.id),
    }),
  );
}
