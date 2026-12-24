import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { searchConformanceCorpus } from "@todo/domain";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_LIST_TEST_BINARY;
const isolation = process.env.TODO_LIST_TEST_ISOLATION;

function run(scenario: string): unknown {
  if (!binary || !isolation)
    throw new Error("Missing packaged binary or isolation profile");
  const scratch = createScratchDirectory("m25l.");
  try {
    const result = spawnSync(
      "/usr/bin/sandbox-exec",
      ["-f", isolation, binary, scenario, join(scratch.path, "t.db")],
      {
        cwd: scratch.path,
        env: {
          ...process.env,
          HOME: scratch.path,
          USERPROFILE: scratch.path,
          TMPDIR: scratch.path,
        },
        encoding: "utf8",
        timeout: 50_000,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.signal, result.stderr).toBeNull();
    expect(result.status, result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  } finally {
    scratch.remove();
  }
}

const operation = "tasks.list";
const completed = [
  {
    stage: "database",
    outcome: "completed",
    metadata: { operation, statement: "store.read" },
    valid: true,
  },
  {
    stage: "task_materialization",
    outcome: "completed",
    metadata: { operation, statement: "store.read" },
    valid: true,
  },
  {
    stage: "graph",
    outcome: "completed",
    metadata: { operation, statement: "store.graph" },
    valid: true,
  },
];
/** One for a whole search, however many fields it prepared. */
const preparation = {
  stage: "search_preparation",
  outcome: "completed",
  metadata: { operation },
  valid: true,
};
const evaluation = (outcome: string) => ({
  stage: "search_evaluation",
  outcome,
  metadata: { operation },
  valid: true,
});
const meter = (work_units: number) => ({
  stage: "search_meter",
  outcome: "completed",
  metadata: { operation, work_units },
  valid: true,
});

describe.skipIf(!binary || !isolation)("packaged Task List", () => {
  it("reads a single Profile cut, strictly decodes M2-6 rows and keeps the requested order", () => {
    expect(run("ordered")).toMatchObject({
      engine: "3.54.1",
      marker: { generation: 1, seq: 8 },
      http: ["a0", "b1", "z4", "\uE000", "😀"].map((id) => ({
        id,
        hasSearch: false,
      })),
      planning: ["b1", "a0", "z4", "😀", "\uE000"],
      wire: {
        blocked: true,
        order: "topo",
        text: "strasse cafe",
        prefix: "B1",
        project: "Client Launch",
        tag: " OPS ",
        status: "open",
        priority: "P1",
        due: "2030-11-01",
        scheduled: "2030-11-01",
        attachment: " RATE ",
        energy: "3",
        estimate: "29",
      },
      selected: [
        {
          id: "b1",
          profile_id: "work",
          title: "🧭 Straße",
          description: "Cafe\u0301",
          status: "open",
          version: 1,
          priority: "P1",
          estimate_min: 29,
          energy: 3,
          due_at: {
            kind: "instant",
            utc: "2030-11-02T01:00:00Z",
            time_zone: "America/Bogota",
          },
          depends_on: ["z4"],
          blocks: [],
          ready: false,
          blocked: true,
          remaining_energy: { energy: 7, unweighted: 0 },
          search_matches: [
            { field: "title", start: 3, end: 9 },
            { field: "description", start: 0, end: 5 },
          ],
        },
      ],
      rejectedFilters: ["None", "None", "None", "None", "None", "None"],
      blank: [[], [], [], [], []],
      excluded: [
        { id: "b1", search_matches: [] },
        { id: "z4", search_matches: [] },
      ],
      absent: completed,
      present: [
        ...completed,
        evaluation("completed"),
        preparation,
        meter(14.4),
      ],
    });
  });

  it("refuses a broad search before flat Today, keeps the typed error and recovers after narrowing", () => {
    const { expected } = searchConformanceCorpus.tooBroad;
    expect(run("too-broad")).toMatchObject({
      marker: { generation: 1, seq: 4 },
      work: expected.work,
      status: 422,
      body: {
        exit_code: 2,
        exit_meaning: "validation or usage",
        generated_at: "2030-11-01T00:00:00Z",
        code: expected.code,
        message:
          "Search is too broad. Narrow the search with a Project, Tag or Status filter, use fewer or shorter words, or quote a phrase.",
      },
      recovery: ["a"],
      stages: [
        ...completed,
        evaluation("failed"),
        preparation,
        meter(expected.work),
      ],
    });
  });
});
