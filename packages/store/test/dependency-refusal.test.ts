import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { Instant, ProfileId, TaskId, Version } from "@todo/domain";
import { createRefusalDatabase, v } from "./refusal-database.ts";

const profile = ProfileId.make("refusals");
const actor = "audit-actor";

const tSeed = Instant.make("2026-11-21T16:29:58.000Z");
const tAddMissing = Instant.make("2026-11-21T16:29:58.188Z");
const tAddCycle = Instant.make("2026-11-21T16:29:58.233Z");
const tRemMissing = Instant.make("2026-11-21T16:29:58.277Z");
const tRemStale = Instant.make("2026-11-21T16:29:58.321Z");

describe("Class 7 and Class 1c Dependency Add/Remove refusal outcomes", () => {
  let env: ReturnType<typeof createRefusalDatabase>;

  beforeEach(() => {
    env = createRefusalDatabase(["work", "personal", "refusals"]);
  });

  afterEach(() => {
    env.close();
  });

  it("matches all four exact c15 literals, indexes TaskAttemptRejected on both dependent and blocker, and keeps History & SSE invariant", () => {
    const depA = TaskId.make("8b681160-e86f-4316-80f1-4e43b933fbdd");
    const blkB = TaskId.make("aeea0309-60e8-4762-84d0-a35c45ef3d28");
    const missing = TaskId.make("bc9f03f0-06f9-4da7-8af5-82af94dc03e9");

    for (const [id, title] of [
      [depA, "Dependent A"],
      [blkB, "Blocker B"],
    ] as const) {
      expect(
        env.runTaskCommand({
          actor,
          profile,
          generation: 1,
          occurredAt: tSeed,
          command: { kind: "CreateTask", id, title },
        }).kind,
      ).toBe("Committed");
    }

    // B depends on A (moves B to version 2).
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tSeed,
        command: {
          kind: "AddDependency",
          dependent_id: blkB,
          blocker_id: depA,
          expectedVersion: v(1),
        },
      }).kind,
    ).toBe("Committed");

    const stateBefore = env.snapshotState();
    const feedBefore = env.readCommittedFeed(profile);

    // 1. Add missing blocker (5-key + details).
    const r1 = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tAddMissing,
      command: {
        kind: "AddDependency",
        dependent_id: depA,
        blocker_id: missing,
        expectedVersion: v(1),
      },
    });
    expect(r1).toMatchObject({
      kind: "Refused",
      seq: 4,
      reason: "dependency_profile_mismatch",
    });

    // 2. Add cycle (7-key + details).
    const r2 = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tAddCycle,
      command: {
        kind: "AddDependency",
        dependent_id: depA,
        blocker_id: blkB,
        expectedVersion: v(1),
      },
    });
    expect(r2).toMatchObject({
      kind: "Refused",
      seq: 5,
      reason: "dependency_cycle",
    });

    // 3. Remove missing blocker (5-key + details).
    const r3 = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tRemMissing,
      command: {
        kind: "RemoveDependency",
        dependent_id: blkB,
        blocker_id: missing,
        expectedVersion: v(1),
      },
    });
    expect(r3).toMatchObject({
      kind: "Refused",
      seq: 6,
      reason: "dependency_profile_mismatch",
    });

    // 4. Stale remove (7-key, no details; B is version 2, expectedVersion 2? Wait: bump B to v3 first to match M7-9.md:184 or test conflict).
    // Bump B to version 3 via EditTask so RemoveDependency at expectedVersion 2 produces the exact M7-9.md:184 conflict literal.
    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tSeed,
        command: {
          kind: "EditTask",
          id: blkB,
          expectedVersion: v(2),
          changes: { title: "Blocker B v3" },
        },
      }).kind,
    ).toBe("Committed");
    const stateAfterEdit = env.snapshotState();
    const feedAfterEdit = env.readCommittedFeed(profile);

    const r4 = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tRemStale,
      command: {
        kind: "RemoveDependency",
        dependent_id: blkB,
        blocker_id: depA,
        expectedVersion: v(2),
      },
    });
    expect(r4).toMatchObject({ kind: "Conflict", seq: 8 });
    expect(env.snapshotState()).toEqual(stateAfterEdit);
    expect(env.readCommittedFeed(profile).entries).toEqual(
      feedAfterEdit.entries,
    );
    expect(stateBefore.edges).toEqual(stateAfterEdit.edges);
    expect(feedBefore.entries.map((entry) => entry.seq)).toEqual([1, 2, 3]);

    const histA = env.readHistory(profile, depA);
    const histB = env.readHistory(profile, blkB);

    const seq4 = histA.find((entry) => entry.seq === 4);
    const seq5A = histA.find((entry) => entry.seq === 5);
    const seq5B = histB.find((entry) => entry.seq === 5);
    const seq6 = histB.find((entry) => entry.seq === 6);
    const seq8A = histA.find((entry) => entry.seq === 8);
    const seq8B = histB.find((entry) => entry.seq === 8);

    // Exact 5-key Add missing blocker (docs/units/M7-9.md:181).
    expect(seq4?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "DependencyAdded",
      task_id: depA,
      details: {
        truncated: false,
        witness: { code: "dependency_profile_mismatch" },
      },
      violations: [
        {
          field: "event",
          code: "dependency_profile_mismatch",
          received: {
            kind: "DependencyAdded",
            occurred_at: tAddMissing,
            dependent_id: depA,
            blocker_id: missing,
            from_version: 1,
          },
        },
      ],
    });
    expect(
      Object.keys(
        seq4?.event.kind === "TaskAttemptRejected"
          ? (seq4.event.violations[0]?.received as Record<string, unknown>)
          : {},
      ),
    ).toEqual([
      "kind",
      "occurred_at",
      "dependent_id",
      "blocker_id",
      "from_version",
    ]);

    // Exact 7-key Add cycle (docs/units/M7-9.md:182) AND indexed under BOTH dependent_id (depA) and blocker_id (blkB).
    const expectedCycleEvent = {
      kind: "TaskAttemptRejected",
      attempted_kind: "DependencyAdded",
      task_id: depA,
      details: {
        truncated: false,
        witness: { code: "dependency_cycle" },
      },
      violations: [
        {
          field: "event",
          code: "dependency_cycle",
          received: {
            kind: "DependencyAdded",
            occurred_at: tAddCycle,
            dependent_id: depA,
            blocker_id: blkB,
            from_version: 1,
            entity_version: 1,
            to_version: 2,
          },
        },
      ],
    };
    expect(seq5A?.event).toMatchObject(expectedCycleEvent);
    expect(seq5B?.event).toMatchObject(expectedCycleEvent);

    // Exact 5-key Remove missing blocker (docs/units/M7-9.md:183).
    expect(seq6?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "DependencyRemoved",
      task_id: blkB,
      details: {
        truncated: false,
        witness: { code: "dependency_profile_mismatch" },
      },
      violations: [
        {
          field: "event",
          code: "dependency_profile_mismatch",
          received: {
            kind: "DependencyRemoved",
            occurred_at: tRemMissing,
            dependent_id: blkB,
            blocker_id: missing,
            from_version: 1,
          },
        },
      ],
    });

    // Exact 7-key Remove stale (docs/units/M7-9.md:184) AND indexed under BOTH blkB and depA!
    const expectedStaleRemoveEvent = {
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tRemStale,
      attempted_kind: "DependencyRemoved",
      task_id: blkB,
      violations: [
        {
          field: "event",
          code: "conflict",
          received: {
            kind: "DependencyRemoved",
            occurred_at: tRemStale,
            dependent_id: blkB,
            blocker_id: depA,
            from_version: 2,
            entity_version: 1,
            to_version: 3,
          },
        },
      ],
    };
    expect(seq8B?.event).toEqual(expectedStaleRemoveEvent);
    expect(seq8A?.event).toEqual(expectedStaleRemoveEvent);
  });

  it("records 7-key received for stale Add, blocked, too_many_dependencies, and MAX_SAFE_INTEGER validation", () => {
    const dep = TaskId.make("dep-1");
    const doneTask = TaskId.make("done-1");
    const openBlocker = TaskId.make("open-blk");

    for (const [id, title] of [
      [dep, "Dependent"],
      [doneTask, "Done Task"],
      [openBlocker, "Open Blocker"],
    ] as const) {
      expect(
        env.runTaskCommand({
          actor,
          profile,
          generation: 1,
          occurredAt: tSeed,
          command: { kind: "CreateTask", id, title },
        }).kind,
      ).toBe("Committed");
    }

    expect(
      env.runTaskCommand({
        actor,
        profile,
        generation: 1,
        occurredAt: tSeed,
        command: {
          kind: "TransitionTask",
          id: doneTask,
          expectedVersion: v(1),
          action: "complete",
        },
      }).kind,
    ).toBe("Committed");

    // 1. Blocked refusal on adding open blocker to done task (7-key + witness).
    const blockedRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tAddCycle,
      command: {
        kind: "AddDependency",
        dependent_id: doneTask,
        blocker_id: openBlocker,
        expectedVersion: v(2),
      },
    });
    expect(blockedRefusal).toMatchObject({
      kind: "Refused",
      reason: "blocked",
    });

    // 2. MAX_SAFE_INTEGER validation refusal (7-key with to_version = MAX_SAFE_INTEGER + 1).
    const maxSafe = Version.make(Number.MAX_SAFE_INTEGER);
    const maxSafeRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tAddCycle,
      command: {
        kind: "AddDependency",
        dependent_id: dep,
        blocker_id: openBlocker,
        expectedVersion: maxSafe,
      },
    });
    expect(maxSafeRefusal).toEqual({
      kind: "Refused",
      seq: 6,
      reason: "validation",
    });

    // 3. Too many dependencies (14th edge refused with 7-key + witness).
    for (let i = 1; i <= 13; i++) {
      const blk = TaskId.make(`blk-${i}`);
      expect(
        env.runTaskCommand({
          actor,
          profile,
          generation: 1,
          occurredAt: tSeed,
          command: { kind: "CreateTask", id: blk, title: `Blocker ${i}` },
        }).kind,
      ).toBe("Committed");
      expect(
        env.runTaskCommand({
          actor,
          profile,
          generation: 1,
          occurredAt: tSeed,
          command: {
            kind: "AddDependency",
            dependent_id: dep,
            blocker_id: blk,
            expectedVersion: v(i),
          },
        }).kind,
      ).toBe("Committed");
    }

    // Bump dep stale add too.
    const staleAdd = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tAddCycle,
      command: {
        kind: "AddDependency",
        dependent_id: dep,
        blocker_id: openBlocker,
        expectedVersion: v(1),
      },
    });
    expect(staleAdd).toMatchObject({ kind: "Conflict" });

    const tooManyRefusal = env.runTaskCommand({
      actor,
      profile,
      generation: 1,
      occurredAt: tAddCycle,
      command: {
        kind: "AddDependency",
        dependent_id: dep,
        blocker_id: openBlocker,
        expectedVersion: v(14),
      },
    });
    expect(tooManyRefusal).toMatchObject({
      kind: "Refused",
      reason: "too_many_dependencies",
    });

    const histDone = env.readHistory(profile, doneTask);
    const histDep = env.readHistory(profile, dep);
    const histOpen = env.readHistory(profile, openBlocker);

    expect(
      histDone.find((entry) => entry.reason === "blocked")?.event,
    ).toMatchObject({
      details: { truncated: false, witness: { code: "blocked" } },
      violations: [
        {
          code: "blocked",
          received: {
            kind: "DependencyAdded",
            dependent_id: doneTask,
            blocker_id: openBlocker,
            from_version: 2,
            entity_version: 1,
            to_version: 3,
          },
        },
      ],
    });
    expect(histDep.find((entry) => entry.seq === 6)?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: tAddCycle,
      attempted_kind: "DependencyAdded",
      task_id: dep,
      violations: [
        {
          field: "event",
          code: "validation",
          received: {
            kind: "DependencyAdded",
            occurred_at: tAddCycle,
            dependent_id: dep,
            blocker_id: openBlocker,
            from_version: Number.MAX_SAFE_INTEGER,
            entity_version: 1,
            to_version: Number.MAX_SAFE_INTEGER + 1,
          },
        },
      ],
    });
    expect(
      histDep.find((entry) => entry.reason === "conflict")?.event,
    ).toMatchObject({
      violations: [
        {
          code: "conflict",
          received: {
            kind: "DependencyAdded",
            dependent_id: dep,
            blocker_id: openBlocker,
            from_version: 1,
            entity_version: 1,
            to_version: 2,
          },
        },
      ],
    });
    expect(
      histOpen.find((entry) => entry.reason === "too_many_dependencies")?.event,
    ).toMatchObject({
      task_id: dep,
      details: {
        truncated: false,
        witness: { code: "too_many_dependencies" },
      },
      violations: [
        {
          code: "too_many_dependencies",
          received: {
            kind: "DependencyAdded",
            dependent_id: dep,
            blocker_id: openBlocker,
            from_version: 14,
            entity_version: 1,
            to_version: 15,
          },
        },
      ],
    });
  });
});
