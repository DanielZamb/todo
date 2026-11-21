import type { DependencyEdge } from "@todo/domain";

/** Dependency identity within one Profile. */
export const edgeKey = ({ dependent_id, blocker_id }: DependencyEdge) =>
  JSON.stringify([dependent_id, blocker_id]);
