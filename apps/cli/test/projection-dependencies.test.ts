import { BatchEdgeReport, GraphReport, Task } from "@todo/contract";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  BatchEdgeReport15,
  batchEdgeShape,
  EdgeReport15,
  GraphReport15,
  graphShape,
} from "../src/dependency-shape.ts";

const TaskId = Task.fields.id;
const ProfileId = Task.fields.profile_id;
const Instant = Task.fields.created_at;
const Version = Task.fields.version;

const makeTask = (id: string, title: string, version = 1) => ({
  title,
  description: null,
  project_id: null,
  priority: "P2" as const,
  scheduled_at: null,
  due_at: null,
  energy: 2,
  estimate_min: null,
  source: "manual" as const,
  tags: [],
  attachments: [],
  id: TaskId.make(id),
  profile_id: ProfileId.make("profile-1"),
  version: Version.make(version),
  status: "open" as const,
  occurrence: null,
  created_at: Instant.make("2026-11-24T00:00:00.000Z"),
  updated_at: Instant.make("2026-11-24T00:00:00.000Z"),
  completed_at: null,
  deleted_at: null,
});

describe("EdgeReport15", () => {
  const encode = Schema.encodeUnknownSync(EdgeReport15);

  it("keeps candidate 15 key order for added/removed and unchanged reports", () => {
    const added = encode({
      generated_at: Instant.make("2026-11-24T00:00:00.000Z"),
      operation_position: { generation: "gen-1", seq: 4 },
      warnings: [
        {
          code: "many_dependencies",
          dependent_id: TaskId.make("task-a"),
          count: 9,
          message:
            "This Task depends on 9 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.",
        },
        {
          code: "redundant_dependency",
          dependent_id: TaskId.make("task-a"),
          blocker_id: TaskId.make("task-b"),
          path: [
            TaskId.make("task-a"),
            TaskId.make("task-m"),
            TaskId.make("task-b"),
          ],
          message: "Already implied.",
        },
      ],
      outcome: "added",
      dependent_id: TaskId.make("task-a"),
      blocker_id: TaskId.make("task-b"),
      from_version: Version.make(1),
      to_version: Version.make(2),
      seq: 4,
    });
    expect(Object.keys(added)).toEqual([
      "operation_position",
      "generated_at",
      "outcome",
      "dependent_id",
      "blocker_id",
      "from_version",
      "to_version",
      "seq",
      "warnings",
    ]);
    expect(Object.keys(added.operation_position ?? {})).toEqual([
      "generation",
      "seq",
    ]);
    expect(Object.keys(added.warnings[0] as object)).toEqual([
      "code",
      "message",
      "dependent_id",
      "count",
    ]);
    expect(Object.keys(added.warnings[1] as object)).toEqual([
      "code",
      "message",
      "dependent_id",
      "blocker_id",
      "path",
    ]);

    const unchanged = encode({
      generated_at: Instant.make("2026-11-24T00:00:00.000Z"),
      outcome: "unchanged",
      dependent_id: TaskId.make("task-a"),
      blocker_id: TaskId.make("task-b"),
      from_version: Version.make(2),
      to_version: Version.make(2),
      seq: null,
      warnings: [],
    });
    expect(Object.keys(unchanged)).toEqual([
      "generated_at",
      "outcome",
      "dependent_id",
      "blocker_id",
      "from_version",
      "to_version",
      "seq",
      "warnings",
    ]);
    expect(unchanged.seq).toBeNull();
  });
});

describe("GraphReport15", () => {
  const encode = Schema.encodeUnknownSync(GraphReport15);

  const baseGraph = (shape: "tree" | "dag" | "single") => ({
    shape,
    ...(shape === "tree" ? { orientation: "converging" as const } : {}),
    generated_at: Instant.make("2026-11-24T00:00:00.000Z"),
    profile_id: ProfileId.make("profile-1"),
    task_id: TaskId.make("task-a"),
    ancestors: [TaskId.make("task-b")],
    descendants: [],
    lightest_next: [TaskId.make("task-b")],
    nodes: [
      {
        remaining_energy: { unweighted: 1, energy: 2 },
        mermaid_id: "n0",
        task: makeTask("task-a", "Root", 3),
        in_degree: 1,
        out_degree: 0,
        ready: false,
        blocked: true,
        depth: 1,
      },
    ],
    edges: [
      {
        blocker_id: TaskId.make("task-b"),
        profile_id: ProfileId.make("profile-1"),
        dependent_id: TaskId.make("task-a"),
      },
    ],
    sources: [TaskId.make("task-b")],
    sinks: [TaskId.make("task-a")],
    topological_order: [TaskId.make("task-b"), TaskId.make("task-a")],
    mermaid: "graph TD\n  n0[Root]",
  });

  it("keeps candidate 15 key order on tree and non-tree graphs and drops extra contract fields", () => {
    const tree = encode(
      Schema.decodeUnknownSync(GraphReport)(baseGraph("tree")),
    );
    expect(Object.keys(tree)).toEqual([
      "generated_at",
      "profile_id",
      "task_id",
      "ancestors",
      "descendants",
      "lightest_next",
      "nodes",
      "edges",
      "sources",
      "sinks",
      "topological_order",
      "mermaid",
      "shape",
      "orientation",
    ]);
    expect(Object.keys(tree.nodes[0] as object)).toEqual([
      "mermaid_id",
      "task",
      "in_degree",
      "out_degree",
      "ready",
      "blocked",
      "depth",
      "remaining_energy",
    ]);
    expect(Object.keys(tree.nodes[0]?.remaining_energy ?? {})).toEqual([
      "energy",
      "unweighted",
    ]);
    expect(Object.keys(tree.edges[0] as object)).toEqual([
      "profile_id",
      "dependent_id",
      "blocker_id",
    ]);
    const taskKeys = Object.keys(tree.nodes[0]?.task ?? {});
    expect(taskKeys).toContain("version");
    expect(taskKeys).not.toContain("entity_version");
    expect(taskKeys).not.toContain("row_version");

    const dag = encode(Schema.decodeUnknownSync(GraphReport)(baseGraph("dag")));
    expect(Object.keys(dag)).toEqual([
      "generated_at",
      "profile_id",
      "task_id",
      "ancestors",
      "descendants",
      "lightest_next",
      "nodes",
      "edges",
      "sources",
      "sinks",
      "topological_order",
      "mermaid",
      "shape",
    ]);

    const extended = Schema.Union(
      GraphReport.members.map((member) =>
        Schema.Struct({
          ...member.fields,
          extra_graph: Schema.String,
          nodes: Schema.Array(
            Schema.Struct({
              ...member.fields.nodes.value.fields,
              extra_node: Schema.String,
              task: Schema.Struct({
                ...Task.fields,
                extra_task: Schema.String,
              }),
            }),
          ),
        }),
      ),
    );
    const frozenExtended = graphShape(extended);
    const base = baseGraph("tree");
    const [baseNode] = base.nodes;
    if (!baseNode) throw new Error("expected node");
    const cut = Schema.encodeUnknownSync(frozenExtended)({
      ...base,
      extra_graph: "drop-me",
      nodes: [
        {
          ...baseNode,
          extra_node: "drop-me",
          task: {
            ...baseNode.task,
            extra_task: "drop-me",
          },
        },
      ],
    } as never) as Record<string, unknown>;
    expect("extra_graph" in cut).toBe(false);
    const cutNode = (cut.nodes as Record<string, unknown>[])[0] ?? {};
    expect("extra_node" in cutNode).toBe(false);
    expect("extra_task" in (cutNode.task as Record<string, unknown>)).toBe(
      false,
    );
  });
});

describe("BatchEdgeReport15", () => {
  const encode = Schema.encodeUnknownSync(BatchEdgeReport15);
  const ts = Instant.make("2026-11-24T00:00:00.000Z");

  const appliedPayload = {
    operation_position: { generation: "gen-1", seq: 7 },
    generated_at: ts,
    dry_run: false as const,
    results: [
      {
        index: 0,
        result: {
          generated_at: ts,
          dependent_id: TaskId.make("task-a"),
          blocker_id: TaskId.make("task-b"),
          from_version: Version.make(1),
          to_version: Version.make(2),
          outcome: "added" as const,
          seq: 7,
          warnings: [],
        },
      },
      {
        index: 1,
        exit_code: 2 as const,
        error: {
          generated_at: ts,
          message: "Cycle detected.",
          exit_code: 2 as const,
          exit_meaning: "validation or usage" as const,
          code: "dependency_cycle" as const,
          details: {
            dependent_id: TaskId.make("task-a"),
            blocker_id: TaskId.make("task-b"),
            path: [
              TaskId.make("task-a"),
              TaskId.make("task-b"),
              TaskId.make("task-a"),
            ],
          },
        },
      },
      {
        index: 2,
        exit_code: 4 as const,
        error: {
          exit_code: 4 as const,
          exit_meaning: "Conflict" as const,
          generated_at: ts,
          code: "occ_conflict" as const,
          message:
            "Task changed. Reload and retry with its current --expected-version.",
          details: { current_version: Version.make(3) },
        },
      },
      {
        index: 3,
        exit_code: 3 as const,
        error: {
          exit_code: 3 as const,
          exit_meaning: "not found or auth missing" as const,
          generated_at: ts,
          code: "auth_required" as const,
          message: "Auth missing",
        },
      },
    ],
  };

  it("keeps candidate 15 key order for applied and preview reports and drops extra contract fields", () => {
    const applied = encode(
      Schema.decodeUnknownSync(BatchEdgeReport)(appliedPayload),
    );
    expect(Object.keys(applied)).toEqual([
      "operation_position",
      "generated_at",
      "dry_run",
      "results",
    ]);
    expect(Object.keys(applied.results[0] as object)).toEqual([
      "index",
      "result",
    ]);
    expect(
      Object.keys(
        (applied.results[0] as { result: Record<string, unknown> }).result,
      ),
    ).toEqual([
      "generated_at",
      "outcome",
      "dependent_id",
      "blocker_id",
      "from_version",
      "to_version",
      "seq",
      "warnings",
    ]);
    expect(Object.keys(applied.results[1] as object)).toEqual([
      "index",
      "error",
      "exit_code",
    ]);
    expect(
      Object.keys(
        (applied.results[1] as { error: Record<string, unknown> }).error,
      ),
    ).toEqual([
      "generated_at",
      "message",
      "exit_code",
      "exit_meaning",
      "code",
      "details",
    ]);
    expect(
      Object.keys(
        (applied.results[2] as { error: Record<string, unknown> }).error,
      ),
    ).toEqual([
      "exit_code",
      "exit_meaning",
      "generated_at",
      "code",
      "message",
      "details",
    ]);
    expect(
      Object.keys(
        (applied.results[3] as { error: Record<string, unknown> }).error,
      ),
    ).toEqual(["exit_code", "exit_meaning", "generated_at", "code", "message"]);

    const [firstApplied] = appliedPayload.results;
    if (!firstApplied || !("result" in firstApplied)) {
      throw new Error("expected applied result row");
    }
    const previewPayload = {
      generated_at: ts,
      dry_run: true as const,
      results: [
        {
          index: 0,
          result: {
            ...firstApplied.result,
            dry_run: true as const,
          },
        },
      ],
    };
    const preview = encode(
      Schema.decodeUnknownSync(BatchEdgeReport)(previewPayload),
    );
    expect(Object.keys(preview)).toEqual([
      "generated_at",
      "dry_run",
      "results",
    ]);
    expect(
      Object.keys(
        (preview.results[0] as { result: Record<string, unknown> }).result,
      ),
    ).toEqual([
      "generated_at",
      "outcome",
      "dependent_id",
      "blocker_id",
      "from_version",
      "to_version",
      "seq",
      "warnings",
      "dry_run",
    ]);

    const extended = Schema.Union(
      BatchEdgeReport.members.map((member) =>
        Schema.Struct({
          ...member.fields,
          extra_batch: Schema.String,
        }),
      ),
    );
    const frozenExtended = batchEdgeShape(extended);
    const appliedCut = Schema.encodeUnknownSync(frozenExtended)({
      ...appliedPayload,
      extra_batch: "drop-me",
    } as never) as Record<string, unknown>;
    const previewCut = Schema.encodeUnknownSync(frozenExtended)({
      ...previewPayload,
      extra_batch: "drop-me",
    } as never) as Record<string, unknown>;
    expect("extra_batch" in appliedCut).toBe(false);
    expect("extra_batch" in previewCut).toBe(false);
  });
});
