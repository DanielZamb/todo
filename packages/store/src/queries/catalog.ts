import { createHash } from "node:crypto";
import {
  type CalendarDate,
  compareNames,
  type Profile,
  type ProfileId,
} from "@todo/domain";
import { liveProfiles } from "../authority/profiles.ts";
import { materializeDependencies } from "../projection/dependencies.ts";
import {
  materializeProjects,
  materializeTags,
} from "../projection/task-definitions.ts";
import { isMaterializedTasks, materializeTasks } from "../projection/tasks.ts";
import type { PublicPosition } from "../sqlite/generation.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { snapshotCacheForLease } from "./profile-snapshot-cache.ts";
import {
  readProfileCountsFromSql,
  readProfileSnapshot,
  readStoreHeader,
} from "./profile-snapshot-read.ts";

export type CatalogKnown = {
  readonly generation: string;
  readonly seq: number;
  readonly day: CalendarDate;
  readonly stamp: string;
};

function stampOf(version: number, profiles: readonly Profile[]) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        version,
        profiles.map(({ id, name, created_at, updated_at }) => [
          id,
          name,
          created_at,
          updated_at,
        ]),
      ]),
    )
    .digest("hex");
}

function canReuse(
  known: CatalogKnown | undefined,
  position: PublicPosition,
  day: CalendarDate,
  stamp: string,
  lease: ReadLease,
) {
  return (
    known !== undefined &&
    known.generation === position.generation &&
    known.day === day &&
    known.stamp === stamp &&
    known.seq <= position.seq &&
    lease.all(
      "SELECT seq FROM op_log WHERE seq > ? AND outcome = 'committed' LIMIT 1",
      known.seq,
    ).length === 0
  );
}

export function readCatalog(
  lease: ReadLease,
  profile: Profile,
  scope: ProfileId | null,
  day: CalendarDate,
  known: CatalogKnown | undefined,
) {
  return lease.measureRead(
    {
      stage: "database",
      metadata: { operation: "reads.catalog", statement: "store.read" },
    },
    () => {
      const header = readStoreHeader(lease);
      const position: PublicPosition = {
        generation: header.publicGeneration,
        seq: header.seq,
      };
      const live = liveProfiles(lease, scope).sort(compareNames);
      const stamp = stampOf(header.userVersion, live);
      if (canReuse(known, position, day, stamp, lease)) {
        return { unchanged: true, position, day, stamp } as const;
      }

      const snapshot = readProfileSnapshot(lease, profile.id, header);
      const cache = snapshotCacheForLease(lease);
      const profiles = live.map((item) => {
        if (item.id === profile.id) {
          return { ...item, ...snapshot.counts };
        }
        const cachedOther = cache?.peek(item.id);
        if (
          cachedOther !== undefined &&
          cachedOther.internalGeneration === header.internalGeneration &&
          cachedOther.publicGeneration === header.publicGeneration &&
          cachedOther.userVersion === header.userVersion &&
          cachedOther.dataVersion === header.dataVersion &&
          cachedOther.purgedCount === header.purgedCount &&
          cachedOther.seq === header.seq
        ) {
          return { ...item, ...cachedOther.counts };
        }
        return { ...item, ...readProfileCountsFromSql(lease, item.id) };
      });

      return {
        unchanged: false,
        position,
        day,
        stamp,
        profiles,
        rows: {
          profile,
          tasks: snapshot.tasks,
          projects: snapshot.projects,
          tags: snapshot.tags,
          dependencies: snapshot.dependencies,
          rawTaskJsonById: snapshot.rawTaskJsonById,
          tasksById: snapshot.tasksById,
        },
      } as const;
    },
  );
}

type CatalogRows = Extract<
  ReturnType<typeof readCatalog>,
  { unchanged: false }
>["rows"];

export function materializeCatalogFacts(rows: CatalogRows) {
  return {
    profile: rows.profile,
    tasks: isMaterializedTasks(rows.tasks)
      ? rows.tasks
      : materializeTasks(rows.tasks),
    projects: Object.isFrozen(rows.projects)
      ? rows.projects
      : materializeProjects(rows.projects),
    tags: Object.isFrozen(rows.tags) ? rows.tags : materializeTags(rows.tags),
    dependencies: Object.isFrozen(rows.dependencies)
      ? rows.dependencies
      : materializeDependencies(rows.dependencies),
  };
}
