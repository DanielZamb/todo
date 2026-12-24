import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import {
  type DependencyEdge,
  dependencyWarnings,
  Instant,
  ProfileId,
  type Task,
  TaskGraph,
  TaskId,
} from "@todo/domain";
import {
  type DependencyCommand,
  dependencyIntent,
} from "../src/append/command.ts";
import { resolveInitialDependencies } from "../src/append/initial-dependencies.ts";
import { resolveDependency } from "../src/append/resolve-dependency.ts";
import { advanceTask } from "../src/append/task-version.ts";
import { migrate } from "../src/migrations/migrate.ts";
import { readDependencies } from "../src/projection/dependencies.ts";
import { readProfileTasks } from "../src/projection/tasks.ts";
import {
  directDependencySubgraphSql,
  readDirectDependencySubgraph,
  readUpstreamSubgraph,
  upstreamSubgraphSql,
} from "../src/projection/upstream-graph.ts";
import type { ReadLease } from "../src/sqlite/transactions.ts";
import { createRefusalDatabase, v } from "./refusal-database.ts";

const workProfile = ProfileId.make("work");
const personalProfile = ProfileId.make("personal");
const actor = "upstream-graph-test";
const t0 = Instant.make("2026-11-21T16:20:53.000Z");

const tid = (name: string) => TaskId.make(name);
const ts = (step: number) =>
  Instant.make(new Date(Date.parse(t0) + step * 1000).toISOString());

function oracleResolveDependency(
  reader: ReadLease,
  profile: ProfileId,
  occurredAt: Instant,
  command: DependencyCommand,
) {
  const graph = TaskGraph.from({
    profile_id: profile,
    tasks: readProfileTasks(reader, profile),
    edges: readDependencies(reader, profile),
  });
  const intent = dependencyIntent(command);
  const { dependent_id, blocker_id } = intent;
  const attempt = {
    kind:
      command.kind === "AddDependency"
        ? ("DependencyAdded" as const)
        : ("DependencyRemoved" as const),
    occurred_at: occurredAt,
    dependent_id,
    blocker_id,
    from_version: command.expectedVersion,
  };
  const proposed = {
    ...attempt,
    entity_version: 1 as const,
    to_version: command.expectedVersion + 1,
  };
  const decision = graph.checkDependencyChange(intent);
  if (
    decision.kind === "refused" &&
    decision.error.code === "dependency_profile_mismatch"
  ) {
    return {
      kind: "refused" as const,
      reason: decision.error.code,
      witness: { ...decision.error, generated_at: occurredAt },
      received: attempt,
    };
  }
  const before = graph.task(dependent_id);
  if (!before) throw new Error("Expected visible dependent");
  const report = {
    generated_at: occurredAt,
    dependent_id,
    blocker_id,
    from_version: before.version,
  };
  if (decision.kind === "unchanged") {
    return {
      kind: "Unchanged" as const,
      ...report,
      to_version: before.version,
      outcome: decision.kind,
      seq: null,
      warnings: decision.warnings,
    };
  }
  if (command.expectedVersion === Number.MAX_SAFE_INTEGER) {
    return {
      kind: "refused" as const,
      reason: "validation" as const,
      received: proposed,
    };
  }
  if (before.version !== command.expectedVersion) {
    return {
      kind: "refused" as const,
      reason: "conflict" as const,
      received: proposed,
    };
  }
  if (decision.kind === "refused") {
    return {
      kind: "refused" as const,
      reason: decision.error.code,
      witness: { ...decision.error, generated_at: occurredAt },
      received: proposed,
    };
  }
  const task = advanceTask(before, occurredAt);
  return {
    kind: "accepted" as const,
    before,
    task,
    event: {
      kind:
        decision.kind === "added"
          ? ("DependencyAdded" as const)
          : ("DependencyRemoved" as const),
      entity_version: 1 as const,
      occurred_at: occurredAt,
      dependent_id,
      blocker_id,
      from_version: before.version,
      to_version: task.version,
    },
    dependency: {
      edge: decision.edge,
      report: {
        ...report,
        to_version: task.version,
        outcome: decision.kind,
        warnings: decision.warnings,
      },
    },
  };
}

function oracleResolveInitialDependencies(
  reader: ReadLease,
  task: Task,
  ids: readonly TaskId[],
) {
  const profile = task.profile_id;
  let graph = TaskGraph.from({
    profile_id: profile,
    tasks: readProfileTasks(reader, profile),
    edges: readDependencies(reader, profile),
  }).withTask(task);
  const edges: DependencyEdge[] = [];
  for (const blocker_id of ids) {
    const decision = graph.changeDependency({
      action: "add",
      dependent_id: task.id,
      blocker_id,
    });
    if (decision.kind === "refused") {
      return {
        kind: "refused" as const,
        reason: decision.error.code,
        witness: { ...decision.error, generated_at: task.created_at },
      };
    }
    if (decision.kind === "added") edges.push(decision.edge);
    graph = decision.graph;
  }
  const count = graph.blockers(task.id).length;
  const warnings = edges.flatMap((edge, index) =>
    dependencyWarnings(graph, edge, count).filter(
      (warning) => warning.code !== "many_dependencies" || index === 0,
    ),
  );
  return { kind: "accepted" as const, edges, warnings };
}

function syntheticTask(
  id: TaskId,
  profile: ProfileId = workProfile,
  overrides: Partial<Task> = {},
): Task {
  return {
    id,
    profile_id: profile,
    version: v(1),
    title: `Task ${id}`,
    description: null,
    project_id: null,
    priority: "P3",
    status: "open",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "manual",
    tags: [],
    attachments: [],
    external_id: null,
    occurrence: null,
    created_at: t0,
    updated_at: t0,
    completed_at: null,
    deleted_at: null,
    ...overrides,
  };
}

function createTask(
  env: ReturnType<typeof createRefusalDatabase>,
  id: string,
  profile: ProfileId = workProfile,
  step = 0,
  extra: Record<string, unknown> = {},
) {
  const res = env.runTaskCommand({
    actor,
    profile,
    generation: 1,
    occurredAt: ts(step),
    command: { kind: "CreateTask", id: tid(id), title: id, ...extra },
  });
  if (res.kind !== "Committed") {
    throw new Error(`Expected CreateTask ${id} commit, got ${res.kind}`);
  }
  return res.task;
}

function addEdge(
  env: ReturnType<typeof createRefusalDatabase>,
  dependent: string,
  blocker: string,
  expectedVersion: number,
  profile: ProfileId = workProfile,
  step = 0,
) {
  const res = env.runTaskCommand({
    actor,
    profile,
    generation: 1,
    occurredAt: ts(step),
    command: {
      kind: "AddDependency",
      dependent_id: tid(dependent),
      blocker_id: tid(blocker),
      expectedVersion: v(expectedVersion),
    },
  });
  if (res.kind !== "Committed") {
    throw new Error(
      `Expected AddDependency ${dependent}->${blocker}, got ${res.kind}`,
    );
  }
  return res;
}

function explainDetails(db: Database, sql: string, params: readonly string[]) {
  const rows = db.query(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{
    readonly detail: string;
  }>;
  return rows.map((r) => r.detail);
}

describe("P1 1e291e17 upstream subgraph projection and equivalence", () => {
  it("uses indexed SEARCH without SCAN on tasks or task_dependencies in EXPLAIN QUERY PLAN", () => {
    const env = createRefusalDatabase(["work", "personal"]);
    try {
      // Seed 500 unrelated tasks + 400 edges so optimizer cannot favor small scans accidentally.
      env.inWriteLease((writer) => {
        for (let i = 0; i < 500; i++) {
          const id = `seed-${String(i).padStart(4, "0")}`;
          writer.run(
            "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)",
            id,
            "work",
            JSON.stringify(syntheticTask(tid(id))),
          );
        }
        for (let i = 1; i < 500; i++) {
          if (i % 5 !== 0) {
            writer.run(
              "INSERT INTO task_dependencies(profile_id, dependent_id, blocker_id) VALUES (?, ?, ?)",
              "work",
              `seed-${String(i).padStart(4, "0")}`,
              `seed-${String(i - 1).padStart(4, "0")}`,
            );
          }
        }
      });

      const oneSeedPlan = explainDetails(env.db, upstreamSubgraphSql(1), [
        "work",
        "seed-0001",
        "work",
        "work",
        "work",
        "work",
      ]);
      const twoSeedPlan = explainDetails(env.db, upstreamSubgraphSql(2), [
        "work",
        "seed-0001",
        "seed-0002",
        "work",
        "work",
        "work",
        "work",
      ]);
      const thirteenSeeds = Array.from(
        { length: 13 },
        (_, i) => `seed-${String(i).padStart(4, "0")}`,
      );
      const batchSeedPlan = explainDetails(env.db, upstreamSubgraphSql(13), [
        "work",
        ...thirteenSeeds,
        "work",
        "work",
        "work",
        "work",
      ]);
      const removePlan = explainDetails(env.db, directDependencySubgraphSql, [
        "work",
        "seed-0001",
        "seed-0000",
        "work",
        "seed-0001",
        "seed-0000",
      ]);

      for (const details of [oneSeedPlan, twoSeedPlan, batchSeedPlan]) {
        expect(
          details.some((d) =>
            /\bSCAN (?:tasks|task_dependencies|t|d)\b/u.test(d),
          ),
        ).toBe(false);
        expect(details.some((d) => /\(profile_id=\?\)$/u.test(d))).toBe(false);
        expect(details).toContain(
          "SEARCH t USING INDEX tasks_id_profile (id=? AND profile_id=?)",
        );
        expect(details).toContain(
          "SEARCH d USING PRIMARY KEY (profile_id=? AND dependent_id=?)",
        );
      }

      expect(
        removePlan.some((d) => /\bSCAN (?:tasks|task_dependencies)\b/u.test(d)),
      ).toBe(false);
      expect(removePlan).toContain(
        "SEARCH tasks USING INDEX tasks_id_profile (id=? AND profile_id=?)",
      );
      expect(removePlan).toContain(
        "SEARCH task_dependencies USING PRIMARY KEY (profile_id=? AND dependent_id=? AND blocker_id=?)",
      );
      expect(() => upstreamSubgraphSql(0)).toThrow(RangeError);
    } finally {
      env.close();
    }
  });

  it("matches full-Profile TaskGraph across cycles, diamonds, 35-hop chains, soft-deleted bridges, done blockers, limits, and RemoveDependency", () => {
    const env = createRefusalDatabase(["work", "personal"]);
    try {
      // Seed unrelated background component to ensure subgraph reads ignore it.
      createTask(env, "bg-0");
      createTask(env, "bg-1");
      addEdge(env, "bg-1", "bg-0", 1);

      // Deep chain c-00 <- c-01 <- ... <- c-34 (35 nodes)
      createTask(env, "c-00");
      for (let i = 1; i < 35; i++) {
        const id = `c-${String(i).padStart(2, "0")}`;
        const prev = `c-${String(i - 1).padStart(2, "0")}`;
        createTask(env, id);
        addEdge(env, id, prev, 1, workProfile, i);
      }

      // Diamond branch c-00 <- d-left, d-right <- d-tip
      createTask(env, "d-left");
      createTask(env, "d-right");
      createTask(env, "d-tip");
      addEdge(env, "d-left", "c-00", 1, workProfile, 40);
      addEdge(env, "d-right", "c-00", 1, workProfile, 41);
      addEdge(env, "d-tip", "d-left", 1, workProfile, 42);
      addEdge(env, "d-tip", "d-right", 2, workProfile, 43);

      // Foreign and deleted endpoints
      createTask(env, "foreign-p", personalProfile, 50);
      createTask(env, "deleted-t", workProfile, 51);
      expect(
        env.runTaskCommand({
          actor,
          profile: workProfile,
          generation: 1,
          occurredAt: ts(52),
          command: {
            kind: "DeleteTask",
            id: tid("deleted-t"),
            expectedVersion: v(1),
          },
        }).kind,
      ).toBe("Committed");

      // Done task + open/snoozed/done/cancelled blockers
      createTask(env, "blk-open");
      env.inWriteLease((writer) => {
        writer.run(
          "INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)",
          "blk-snoozed",
          "work",
          JSON.stringify(
            syntheticTask(tid("blk-snoozed"), workProfile, {
              status: "snoozed",
            }),
          ),
        );
      });
      createTask(env, "blk-done");
      createTask(env, "blk-cancelled");
      createTask(env, "dep-done");
      env.runTaskCommand({
        actor,
        profile: workProfile,
        generation: 1,
        occurredAt: ts(54),
        command: {
          kind: "TransitionTask",
          id: tid("blk-done"),
          action: "complete",
          expectedVersion: v(1),
        },
      });
      env.runTaskCommand({
        actor,
        profile: workProfile,
        generation: 1,
        occurredAt: ts(55),
        command: {
          kind: "TransitionTask",
          id: tid("blk-cancelled"),
          action: "cancel",
          expectedVersion: v(1),
        },
      });
      env.runTaskCommand({
        actor,
        profile: workProfile,
        generation: 1,
        occurredAt: ts(56),
        command: {
          kind: "TransitionTask",
          id: tid("dep-done"),
          action: "complete",
          expectedVersion: v(1),
        },
      });

      // Limit testing: lim-dep depends on 13 lim-b-00..lim-b-12 plus lim-extra available
      createTask(env, "lim-dep");
      for (let i = 0; i <= 13; i++)
        createTask(env, `lim-b-${String(i).padStart(2, "0")}`);
      for (let i = 0; i < 13; i++) {
        addEdge(
          env,
          "lim-dep",
          `lim-b-${String(i).padStart(2, "0")}`,
          i + 1,
          workProfile,
          60 + i,
        );
      }

      const probes: DependencyCommand[] = [
        // Self cycle
        {
          kind: "AddDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("c-00"),
          expectedVersion: v(1),
        },
        // Deep 35-hop cycle
        {
          kind: "AddDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("c-34"),
          expectedVersion: v(1),
        },
        // Version conflict MUST precede cycle
        {
          kind: "AddDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("c-34"),
          expectedVersion: v(99),
        },
        // MAX_SAFE_INTEGER validation
        {
          kind: "AddDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("c-01"),
          expectedVersion: v(Number.MAX_SAFE_INTEGER),
        },
        // Redundant diamond warning
        {
          kind: "AddDependency",
          dependent_id: tid("d-tip"),
          blocker_id: tid("c-00"),
          expectedVersion: v(3),
        },
        // Duplicate unchanged (even with stale Version)
        {
          kind: "AddDependency",
          dependent_id: tid("d-tip"),
          blocker_id: tid("d-left"),
          expectedVersion: v(99),
        },
        // Done task with resolved vs open/snoozed blockers
        {
          kind: "AddDependency",
          dependent_id: tid("dep-done"),
          blocker_id: tid("blk-open"),
          expectedVersion: v(2),
        },
        {
          kind: "AddDependency",
          dependent_id: tid("dep-done"),
          blocker_id: tid("blk-snoozed"),
          expectedVersion: v(2),
        },
        {
          kind: "AddDependency",
          dependent_id: tid("dep-done"),
          blocker_id: tid("blk-done"),
          expectedVersion: v(2),
        },
        {
          kind: "AddDependency",
          dependent_id: tid("dep-done"),
          blocker_id: tid("blk-cancelled"),
          expectedVersion: v(2),
        },
        // Missing, deleted, and foreign endpoints (both add and remove)
        {
          kind: "AddDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("missing"),
          expectedVersion: v(1),
        },
        {
          kind: "AddDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("deleted-t"),
          expectedVersion: v(1),
        },
        {
          kind: "AddDependency",
          dependent_id: tid("deleted-t"),
          blocker_id: tid("c-00"),
          expectedVersion: v(2),
        },
        {
          kind: "AddDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("foreign-p"),
          expectedVersion: v(1),
        },
        {
          kind: "RemoveDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("foreign-p"),
          expectedVersion: v(1),
        },
        {
          kind: "RemoveDependency",
          dependent_id: tid("deleted-t"),
          blocker_id: tid("c-00"),
          expectedVersion: v(2),
        },
        // Limit 14 refusal + conflict precedes limit
        {
          kind: "AddDependency",
          dependent_id: tid("lim-dep"),
          blocker_id: tid("lim-b-13"),
          expectedVersion: v(14),
        },
        {
          kind: "AddDependency",
          dependent_id: tid("lim-dep"),
          blocker_id: tid("lim-b-13"),
          expectedVersion: v(1),
        },
        // Remove existing, missing edge (unchanged at stale version), self-remove, stale remove on existing
        {
          kind: "RemoveDependency",
          dependent_id: tid("d-tip"),
          blocker_id: tid("d-right"),
          expectedVersion: v(3),
        },
        {
          kind: "RemoveDependency",
          dependent_id: tid("d-tip"),
          blocker_id: tid("d-right"),
          expectedVersion: v(99),
        },
        {
          kind: "RemoveDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("c-05"),
          expectedVersion: v(99),
        },
        {
          kind: "RemoveDependency",
          dependent_id: tid("c-00"),
          blocker_id: tid("c-00"),
          expectedVersion: v(99),
        },
      ];

      env.inReadLease((lease) => {
        for (const command of probes) {
          expect(
            resolveDependency(lease, workProfile, ts(100), command),
          ).toEqual(
            oracleResolveDependency(lease, workProfile, ts(100), command),
          );
        }

        // Initial dependencies parity (normal, diamond redundancy, >8 warning, >13 refusal, blocked, missing, deleted, self)
        const initialProbes: Array<[Task, readonly TaskId[]]> = [
          [syntheticTask(tid("new-normal")), [tid("d-left"), tid("d-right")]],
          [syntheticTask(tid("new-redundant")), [tid("d-tip"), tid("c-00")]],
          [
            syntheticTask(tid("new-nine")),
            Array.from({ length: 9 }, (_, i) =>
              tid(`lim-b-${String(i).padStart(2, "0")}`),
            ),
          ],
          [
            syntheticTask(tid("new-fourteen")),
            Array.from({ length: 14 }, (_, i) =>
              tid(`lim-b-${String(i).padStart(2, "0")}`),
            ),
          ],
          [
            syntheticTask(tid("new-done"), workProfile, {
              status: "done",
              completed_at: t0,
            }),
            [tid("blk-open")],
          ],
          [
            syntheticTask(tid("new-done-ok"), workProfile, {
              status: "done",
              completed_at: t0,
            }),
            [tid("blk-done"), tid("blk-cancelled")],
          ],
          [syntheticTask(tid("new-missing")), [tid("missing")]],
          [syntheticTask(tid("new-deleted")), [tid("deleted-t")]],
          [syntheticTask(tid("new-foreign")), [tid("foreign-p")]],
          [syntheticTask(tid("new-self")), [tid("new-self")]],
        ];
        for (const [task, ids] of initialProbes) {
          expect(resolveInitialDependencies(lease, task, ids)).toEqual(
            oracleResolveInitialDependencies(lease, task, ids),
          );
        }

        // Read minimal subgraph invariants on soft-deleted endpoints
        expect(
          readUpstreamSubgraph(lease, workProfile, [tid("deleted-t")]).tasks,
        ).toEqual([]);
        expect(
          readDirectDependencySubgraph(
            lease,
            workProfile,
            tid("c-01"),
            tid("c-00"),
          ).edges,
        ).toEqual([
          {
            profile_id: workProfile,
            dependent_id: tid("c-01"),
            blocker_id: tid("c-00"),
          },
        ]);
      });
    } finally {
      env.close();
    }
  });

  it("stops recursion at soft-deleted bridge tasks and filters out dangling edges cleanly", () => {
    const env = createRefusalDatabase(["work"]);
    try {
      createTask(env, "leaf");
      createTask(env, "bridge");
      createTask(env, "root");
      addEdge(env, "bridge", "root", 1);
      addEdge(env, "leaf", "bridge", 1);

      // Simulate dangling edges past a soft-deleted bridge row in tasks.
      env.inWriteLease((writer) => {
        writer.run(
          "UPDATE tasks SET payload = json_set(payload, '$.deleted_at', ?) WHERE id = ?",
          ts(10),
          "bridge",
        );
      });

      env.inReadLease((lease) => {
        const sub = readUpstreamSubgraph(lease, workProfile, [tid("leaf")]);
        expect(sub.tasks.map((task) => task.id)).toEqual(["leaf"]);
        expect(sub.edges).toEqual([]);

        const direct = readDirectDependencySubgraph(
          lease,
          workProfile,
          tid("leaf"),
          tid("bridge"),
        );
        expect(direct.tasks.map((task) => task.id)).toEqual(["leaf"]);
        expect(direct.edges).toEqual([]);

        const cmd: DependencyCommand = {
          kind: "AddDependency",
          dependent_id: tid("root"),
          blocker_id: tid("leaf"),
          expectedVersion: v(1),
        };
        expect(resolveDependency(lease, workProfile, ts(11), cmd)).toEqual(
          oracleResolveDependency(lease, workProfile, ts(11), cmd),
        );
      });
    } finally {
      env.close();
    }
  });

  it("matches full-Profile oracle across randomized 200-task multi-profile graph fuzzing and end-to-end History", () => {
    const env = createRefusalDatabase(["work", "personal"]);
    try {
      const workIds = Array.from({ length: 40 }, (_, i) => `w-${i}`);
      const pickWork = (index: number) => {
        const value = workIds[index];
        if (value === undefined) throw new Error(`Missing workId at ${index}`);
        return value;
      };
      for (let i = 0; i < 40; i++) createTask(env, pickWork(i), workProfile, i);
      for (let i = 0; i < 8; i++)
        createTask(env, `p-${i}`, personalProfile, 50 + i);
      // Background unrelated components to keep total profile tasks > 200
      for (let i = 40; i < 200; i++)
        createTask(env, `u-${i}`, workProfile, 60 + i);

      let state = 0x9e3779b9;
      const nextInt = (bound: number) => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state % bound;
      };

      const versions = new Map<string, number>(workIds.map((id) => [id, 1]));
      const deleted = new Set<string>();
      let step = 300;
      let checked = 0;

      for (let round = 0; round < 160; round++) {
        step += 1;
        const op = nextInt(10);
        if (op < 5) {
          const dep = pickWork(nextInt(workIds.length));
          const blk =
            nextInt(12) === 0 ? "p-0" : pickWork(nextInt(workIds.length));
          const stale = nextInt(4) === 0;
          const expected = stale ? 99 : (versions.get(dep) ?? 1);
          const cmd: DependencyCommand = {
            kind: "AddDependency",
            dependent_id: tid(dep),
            blocker_id: tid(blk),
            expectedVersion: v(expected),
          };
          const oracle = env.inReadLease((lease) => {
            const actual = resolveDependency(lease, workProfile, ts(step), cmd);
            const expectedRes = oracleResolveDependency(
              lease,
              workProfile,
              ts(step),
              cmd,
            );
            expect(actual).toEqual(expectedRes);
            return expectedRes;
          });
          const res = env.runTaskCommand({
            actor,
            profile: workProfile,
            generation: 1,
            occurredAt: ts(step),
            command: cmd,
          });
          expect(res.kind).toBe(
            oracle.kind === "accepted"
              ? "Committed"
              : oracle.kind === "Unchanged"
                ? "Unchanged"
                : oracle.reason === "conflict"
                  ? "Conflict"
                  : "Refused",
          );
          if (res.kind === "Committed") versions.set(dep, res.task.version);
          checked += 1;
        } else if (op < 8) {
          const dep = pickWork(nextInt(workIds.length));
          const blk =
            nextInt(10) === 0
              ? "missing-id"
              : pickWork(nextInt(workIds.length));
          const stale = nextInt(4) === 0;
          const expected = stale ? 99 : (versions.get(dep) ?? 1);
          const cmd: DependencyCommand = {
            kind: "RemoveDependency",
            dependent_id: tid(dep),
            blocker_id: tid(blk),
            expectedVersion: v(expected),
          };
          const oracle = env.inReadLease((lease) => {
            const actual = resolveDependency(lease, workProfile, ts(step), cmd);
            const expectedRes = oracleResolveDependency(
              lease,
              workProfile,
              ts(step),
              cmd,
            );
            expect(actual).toEqual(expectedRes);
            return expectedRes;
          });
          const res = env.runTaskCommand({
            actor,
            profile: workProfile,
            generation: 1,
            occurredAt: ts(step),
            command: cmd,
          });
          expect(res.kind).toBe(
            oracle.kind === "accepted"
              ? "Committed"
              : oracle.kind === "Unchanged"
                ? "Unchanged"
                : oracle.reason === "conflict"
                  ? "Conflict"
                  : "Refused",
          );
          if (res.kind === "Committed") versions.set(dep, res.task.version);
          checked += 1;
        } else if (op === 8) {
          const id = `dyn-${round}`;
          const picks = Array.from({ length: 1 + nextInt(4) }, () =>
            pickWork(nextInt(workIds.length)),
          );
          const unique = [...new Set(picks)].map(tid);
          const draft = syntheticTask(tid(id), workProfile, {
            created_at: ts(step),
            updated_at: ts(step),
          });
          const oracle = env.inReadLease((lease) => {
            const actual = resolveInitialDependencies(lease, draft, unique);
            const expectedRes = oracleResolveInitialDependencies(
              lease,
              draft,
              unique,
            );
            expect(actual).toEqual(expectedRes);
            return expectedRes;
          });
          const res = env.runTaskCommand({
            actor,
            profile: workProfile,
            generation: 1,
            occurredAt: ts(step),
            command: {
              kind: "CreateTask",
              id: tid(id),
              title: id,
              depends_on: unique,
            },
          });
          expect(res.kind).toBe(
            oracle.kind === "accepted" ? "Committed" : "Refused",
          );
          if (res.kind === "Committed") {
            workIds.push(id);
            versions.set(id, 1);
          }
          checked += 1;
        } else {
          const target = pickWork(nextInt(workIds.length));
          if (!deleted.has(target) && nextInt(3) === 0) {
            const res = env.runTaskCommand({
              actor,
              profile: workProfile,
              generation: 1,
              occurredAt: ts(step),
              command: {
                kind: "TransitionTask",
                id: tid(target),
                action: "complete",
                expectedVersion: v(versions.get(target) ?? 1),
              },
            });
            if (res.kind === "Committed")
              versions.set(target, res.task.version);
          }
        }
      }
      expect(checked).toBeGreaterThan(100);
      expect(env.readAllOpLog().length).toBeGreaterThan(200);
    } finally {
      env.close();
    }
  });

  it("terminates on a corrupted committed cycle and emits graph Spans with { operation: 'tasks.write', statement: 'store.graph' }", () => {
    const env = createRefusalDatabase(["work"]);
    try {
      const spans: unknown[] = [];
      createTask(env, "s-a", workProfile, 1);
      createTask(env, "s-b", workProfile, 2);

      // Accepted AddDependency
      expect(
        env.runTaskCommand({
          actor,
          profile: workProfile,
          generation: 1,
          occurredAt: ts(3),
          command: {
            kind: "AddDependency",
            dependent_id: tid("s-a"),
            blocker_id: tid("s-b"),
            expectedVersion: v(1),
          },
          observe: (sample) => spans.push(sample),
        }).kind,
      ).toBe("Committed");

      // Refused cycle AddDependency
      expect(
        env.runTaskCommand({
          actor,
          profile: workProfile,
          generation: 1,
          occurredAt: ts(4),
          command: {
            kind: "AddDependency",
            dependent_id: tid("s-b"),
            blocker_id: tid("s-a"),
            expectedVersion: v(1),
          },
          observe: (sample) => spans.push(sample),
        }).kind,
      ).toBe("Refused");

      // CreateTask with depends_on
      expect(
        env.runTaskCommand({
          actor,
          profile: workProfile,
          generation: 1,
          occurredAt: ts(5),
          command: {
            kind: "CreateTask",
            id: tid("s-c"),
            title: "s-c",
            depends_on: [tid("s-a")],
          },
          observe: (sample) => spans.push(sample),
        }).kind,
      ).toBe("Committed");

      const graphSpans = spans.filter(
        (
          s,
        ): s is {
          stage: string;
          outcome: string;
          metadata: Record<string, string>;
        } =>
          typeof s === "object" &&
          s !== null &&
          (s as { stage?: string }).stage === "graph",
      );
      expect(graphSpans.map((s) => s.outcome)).toEqual([
        "completed",
        "refused",
        "completed",
      ]);
      for (const sample of graphSpans) {
        expect(sample.metadata).toEqual({
          operation: "tasks.write",
          statement: "store.graph",
        });
      }
    } finally {
      env.close();
    }

    // Corrupted committed cycle terminates via UNION deduplication and throws RangeError.
    const corrupt = new Database(":memory:", { strict: true });
    corrupt.exec("PRAGMA foreign_keys = ON;");
    if (!("function" in corrupt) || typeof corrupt.function !== "function") {
      throw new Error("Bun SQLite cannot register domain functions");
    }
    corrupt.function("domain_write_allowed", () => 1);
    corrupt.function("purge_history_allowed", () => 0);
    migrate(corrupt, 0);
    corrupt
      .query(
        "INSERT INTO profiles(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
      )
      .run("work", "work", t0, t0);
    corrupt
      .query("INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)")
      .run("a", "work", JSON.stringify(syntheticTask(tid("a"))));
    corrupt
      .query("INSERT INTO tasks(id, profile_id, payload) VALUES (?, ?, ?)")
      .run("b", "work", JSON.stringify(syntheticTask(tid("b"))));
    corrupt.exec(
      "INSERT INTO task_dependencies(profile_id, dependent_id, blocker_id) VALUES ('work', 'a', 'b'), ('work', 'b', 'a')",
    );
    const lease: ReadLease = {
      all: (sql, ...bindings) => corrupt.query(sql).all(...bindings),
      measureRead: (_phase, run) => run(),
      recordRead: () => undefined,
    };
    expect(() =>
      resolveDependency(lease, workProfile, t0, {
        kind: "AddDependency",
        dependent_id: tid("a"),
        blocker_id: tid("b"),
        expectedVersion: v(1),
      }),
    ).toThrow(RangeError);
    corrupt.close(true);
  });
});
