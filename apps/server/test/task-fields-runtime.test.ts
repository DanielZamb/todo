import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { TaskWrite } from "@todo/contract";
import { Schema } from "effect";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";

const binary = process.env.TODO_TASK_FIELDS_TEST_BINARY;
const profile = process.env.TODO_APPEND_TEST_ISOLATION;
const instant = "2026-11-21T10:45:40Z";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u,
);

function run(scenario: string): unknown {
  if (!binary || !profile)
    throw new Error("Missing packaged binary or isolation profile");
  const scratch = createScratchDirectory("todo-m24-fields-");
  try {
    const result = spawnSync(
      "/usr/bin/sandbox-exec",
      ["-f", profile, binary, scenario, join(scratch.path, "todo.db")],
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

function invalid(message = "validation") {
  return {
    _tag: "InvalidTask",
    exit_code: 2,
    exit_meaning: "validation or usage",
    message,
  };
}
function conflict(latest: unknown) {
  return { _tag: "Conflict", exit_code: 4, exit_meaning: "Conflict", latest };
}
function edge(dependent_id: string, blocker_id: string) {
  return { profile_id: "work", dependent_id, blocker_id };
}

function redundant(dependent_id: string) {
  return {
    code: "redundant_dependency",
    message:
      "This Dependency is already implied by this path. The direct Dependency is kept.",
    dependent_id,
    blocker_id: "b00",
    path: ["b00", "b01", dependent_id],
  };
}
const nineAdvice =
  "This Task depends on 9 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.";
const thirteenAdvice =
  "This Task depends on 13 Tasks. That's a lot for one Task. It might be a whole Project, or it might be clearer to add a few intermediate Tasks that each depend on part of this work.";
const nineWarning = {
  code: "many_dependencies",
  dependent_id: "nine",
  count: 9,
  message: nineAdvice,
};
const thirteenWarning = {
  code: "many_dependencies",
  dependent_id: "thirteen",
  count: 13,
  message: thirteenAdvice,
};
const graphExit = {
  exit_code: 2,
  exit_meaning: "validation or usage",
  generated_at: instant,
};
const rawTask = { entity_version: 1, row_version: 1 };
const blockerIds = [
  "b00",
  "b01",
  "b02",
  "b03",
  "b04",
  "b05",
  "b06",
  "b07",
  "b08",
  "b09",
  "b10",
  "b11",
  "b12",
];

describe.skipIf(!binary || !profile)("packaged M2-4 Task fields", () => {
  it("forwards scalar fields and reads the four live replies and their historical versions", () => {
    const result = run("fields");
    const { results } = Schema.decodeUnknownSync(
      Schema.Struct({ results: Schema.Array(TaskWrite) }),
    )(result);
    expect(results.map(({ id, version }) => [id, version])).toEqual([
      ["A", 1],
      ["B", 1],
      ["A", 2],
      ["A", 3],
      ["A", 4],
      ["A", 5],
      ["A", 6],
      ["A", 7],
      ["A", 8],
      ["A", 9],
    ]);
    expect(results[0]).toMatchObject({
      title: "  Literal title  ",
      description: "A description",
      priority: "P1",
      scheduled_at: { kind: "date", date: "2026-11-21" },
      due_at: { kind: "instant", utc: instant, time_zone: "America/Bogota" },
      energy: 4,
      estimate_min: 35,
      source: "agent",
    });
    expect(results[2]).toMatchObject({
      title: "Edited",
      description: null,
      priority: "P4",
      scheduled_at: null,
      due_at: null,
      energy: null,
      estimate_min: null,
      source: "import",
    });
    expect(results[6]).toMatchObject({ status: "done", completed_at: instant });
    expect(results[7]).toMatchObject({ status: "open", completed_at: null });
    expect(results[8]).toMatchObject({
      status: "cancelled",
      completed_at: null,
    });
    expect(results[9]).toMatchObject({
      status: "cancelled",
      deleted_at: instant,
      dry_run: false,
    });
    expect(result).toMatchObject({
      engine: {
        version: "3.54.1",
        sourceId:
          "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
      },
      reopened: {
        work: {
          history: [
            { event: { kind: "TaskCreated", task: rawTask } },
            { event: { kind: "TaskCreated", task: rawTask } },
            {
              event: {
                kind: "TaskEdited",
                before: rawTask,
                after: { entity_version: 1, row_version: 2 },
              },
            },
            { event: { kind: "TaskEdited", after: { row_version: 3 } } },
            { event: { kind: "TaskEdited", after: { row_version: 4 } } },
            { event: { kind: "TaskEdited", after: { row_version: 5 } } },
            {
              event: {
                kind: "TaskCompleted",
                before: { row_version: 5 },
                after: { row_version: 6 },
                next_occurrences: [],
              },
            },
            {
              event: {
                kind: "TaskReopened",
                before: { row_version: 6 },
                after: { row_version: 7 },
              },
            },
            {
              event: {
                kind: "TaskCancelled",
                before: { row_version: 7 },
                after: { row_version: 8 },
                next_occurrences: [],
              },
            },
            {
              event: {
                kind: "TaskDeleted",
                before: { row_version: 8 },
                after: { row_version: 9 },
              },
            },
          ],
        },
      },
      wakes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    });
  });

  it("resolves exact Project names and folds and combines Tag names and IDs", () => {
    const result = run("fields");
    expect(result).toMatchObject({
      results: expect.arrayContaining([
        expect.objectContaining({ id: "B", version: 1 }),
      ]),
    });
    const { results } = Schema.decodeUnknownSync(
      Schema.Struct({ results: Schema.Array(TaskWrite) }),
    )(result);
    const [initial, combined, named, cleared, assigned, nullId] = results;
    if (!initial || !combined || !named || !cleared || !assigned || !nullId)
      throw new Error("Missing metadata result");
    expect(initial.project_id).toEqual(uuid);
    expect(named.project_id).toEqual(uuid);
    expect(named.project_id).not.toBe(initial.project_id);
    expect([
      combined.project_id,
      cleared.project_id,
      assigned.project_id,
      nullId.project_id,
    ]).toEqual([
      initial.project_id,
      null,
      initial.project_id,
      initial.project_id,
    ]);
    expect(initial.tags).toEqual([uuid, uuid]);
    expect(combined.tags).toEqual([initial.tags[0], uuid]);
    expect(named.tags).toEqual([combined.tags[1]]);
    expect([cleared.tags, assigned.tags, nullId.tags]).toEqual([
      [],
      [initial.tags[0]],
      [],
    ]);
    expect(result).toMatchObject({
      reopened: {
        work: {
          view: {
            catalog: {
              projects: [
                {
                  id: initial.project_id,
                  name: " Launch ",
                  open_task_count: 1,
                },
                { id: named.project_id, name: "launch", open_task_count: 0 },
              ],
              tags: [
                { name: "gamma", open_task_count: 1 },
                { name: "news", open_task_count: 1 },
                { name: "photo", open_task_count: 0 },
              ],
            },
          },
          history: [
            {
              event: {
                project: {
                  id: initial.project_id,
                  profile_id: "work",
                  name: " Launch ",
                  created_at: instant,
                  updated_at: instant,
                },
                tags: [
                  { id: initial.tags[0], name: "news" },
                  { id: initial.tags[1], name: "photo" },
                ],
              },
            },
            {
              event: {
                project: { id: initial.project_id },
                tags: [{ name: "news" }, { name: "gamma" }],
              },
            },
            {
              event: {
                project_before: { id: initial.project_id },
                project_after: { id: named.project_id },
                tags_before: [{ name: "news" }, { name: "photo" }],
                tags_after: [{ name: "gamma" }],
              },
            },
            {
              event: {
                project_before: { id: named.project_id },
                project_after: null,
                tags_after: [],
              },
            },
            {
              event: {
                project_before: null,
                project_after: { id: initial.project_id },
                tags_after: [{ name: "news" }],
              },
            },
            {
              event: {
                project_before: { id: initial.project_id },
                project_after: { id: initial.project_id },
                tags_after: [],
              },
            },
            ...Array.from({ length: 4 }, () => expect.any(Object)),
          ],
        },
      },
    });
  });

  it("refuses unknown and foreign definition IDs, duplicate explicit IDs, and Tag growth", () => {
    expect(run("metadata")).toMatchObject({
      results: {
        unknownProject: invalid(),
        foreignProject: invalid(),
        foreignTag: invalid(),
        duplicateIds: invalid(),
        expanded: invalid(),
      },
      wakes: [1, 2],
      reopened: {
        work: {
          tasks: [{ id: "A", version: 1 }],
          projects: [{ name: "Scoped", profile_id: "work" }],
          tags: [{ name: "scoped", profile_id: "work" }],
        },
        personal: {
          tasks: [{ id: "P", version: 1 }],
          projects: [{ name: "Scoped", profile_id: "personal" }],
          tags: [{ name: "scoped", profile_id: "personal" }],
        },
      },
    });
  });

  it("maps generated definition identity conflicts to 409 with the correct latest", () => {
    expect(run("metadata")).toMatchObject({
      results: {
        projectCollision: conflict(null),
        tagCollision: conflict(null),
        editCollision: conflict(
          expect.objectContaining({ id: "A", version: 1 }),
        ),
      },
      reopened: {
        work: {
          history: [
            { outcome: "committed" },
            ...Array.from({ length: 5 }, () => ({ reason: "validation" })),
            { reason: "conflict", outcome: "rejected" },
            {
              reason: "conflict",
              outcome: "rejected",
              event: {
                attempted_kind: "TaskEdited",
                violations: [
                  {
                    field: "event",
                    code: "conflict",
                    received: {
                      kind: "TaskEdited",
                      entity_version: 1,
                      occurred_at: instant,
                      before: expect.objectContaining({
                        id: "A",
                        row_version: 1,
                      }),
                      after: expect.objectContaining({
                        id: "A",
                        row_version: 2,
                      }),
                      series_before: null,
                      series_after: null,
                      project_before: expect.objectContaining({
                        name: "Scoped",
                      }),
                      project_after: expect.objectContaining({
                        name: "Scoped",
                      }),
                      tags_before: [
                        expect.objectContaining({ name: "scoped" }),
                      ],
                      tags_after: [expect.objectContaining({ name: "scoped" })],
                    },
                  },
                ],
              },
            },
            { reason: "conflict", outcome: "rejected" },
          ],
        },
      },
    });
  });

  it("compares competing external IDs under Writer and preserves omission null value and scope", () => {
    const result = run("external");
    expect(result).toMatchObject({
      results: {
        accepted: { id: "A", version: 1, external_id: "shared" },
        competing: invalid("external_id_conflict"),
        sameName: { id: "C", version: 1 },
        sibling: { id: "P", version: 1, external_id: "shared" },
        duplicateEdit: invalid("external_id_conflict"),
        preserve: {
          id: "A",
          title: "A edited",
          version: 2,
          external_id: "shared",
        },
        clear: { id: "A", version: 3, external_id: null },
        claim: { id: "C", version: 2, title: "C", external_id: "shared" },
        keepOwn: { id: "C", version: 3, external_id: "shared" },
      },
      wakes: [1, 3, 4, 6, 7, 8, 9, 10],
      reopened: {
        work: { projects: [{ name: "Winner" }], tags: [{ name: "common" }] },
      },
    });
    const { results } = Schema.decodeUnknownSync(
      Schema.Struct({
        results: Schema.Struct({
          accepted: TaskWrite,
          sameName: TaskWrite,
          sibling: TaskWrite,
        }),
      }),
    )(result);
    expect(results.sameName).not.toHaveProperty("external_id");
    expect(results.sameName.project_id).toBe(results.accepted.project_id);
    expect(results.sameName.tags).toEqual(results.accepted.tags);
    expect(results.sibling.project_id).not.toBe(results.accepted.project_id);
    expect(results.sibling.tags).not.toEqual(results.accepted.tags);
  });

  it("retains the deleted Task's external ID by Profile and Task ID globally", () => {
    expect(run("external")).toMatchObject({
      results: {
        removed: {
          id: "C",
          version: 4,
          external_id: "shared",
          deleted_at: instant,
        },
        tombstoneExternal: invalid("external_id_conflict"),
        tombstoneExternalEdit: invalid("external_id_conflict"),
        tombstoneId: conflict(null),
      },
      reopened: {
        work: {
          tasks: [
            { id: "A", external_id: null },
            { id: "C", external_id: "shared", deleted_at: instant },
          ],
        },
        personal: {
          tasks: [{ id: "P", external_id: "shared" }],
          history: [{ outcome: "committed" }, { seq: 12, reason: "conflict" }],
        },
      },
    });
  });

  it("keeps candidate 15 refusal precedence when multiple metadata rules apply", () => {
    expect(run("external")).toMatchObject({
      results: {
        duplicateTagsExternal: invalid("external_id_conflict"),
        unknownDefinition: invalid(),
        collidingTagGrowth: conflict(null),
        externalAndGrowth: invalid(),
      },
      reopened: {
        work: { projects: [{ name: "Winner" }], tags: [{ name: "common" }] },
      },
      wakes: [1, 3, 4, 6, 7, 8, 9, 10],
    });
  });

  it("keeps literal Attachments for all reference kinds with server IDs and timestamps", () => {
    const result = run("attachments");
    const { results } = Schema.decodeUnknownSync(
      Schema.Struct({
        results: Schema.Struct({
          allKinds: TaskWrite,
          empty: TaskWrite,
          file: Schema.String,
          image: Schema.String,
          linkToFile: Schema.String,
        }),
      }),
    )(result);
    const refs = [
      {
        kind: "link",
        url: "mailto:user@example.test",
        label: "mail",
        name: "Alias",
        id: uuid,
        added_at: instant,
      },
      {
        kind: "link",
        url: "HTTPS://user:pass@example.test/Path",
        label: "literal",
        id: uuid,
        added_at: instant,
      },
      {
        kind: "file",
        path: results.file,
        name: "Notes.txt",
        label: "notes",
        id: uuid,
        added_at: instant,
      },
      {
        kind: "image",
        path: results.image,
        name: "Image.png",
        id: uuid,
        added_at: instant,
      },
      { kind: "file", path: results.linkToFile, id: uuid, added_at: instant },
    ];
    expect(results.file).toMatch(/\/a file:literal[.]txt$/u);
    expect(results.allKinds.attachments).toEqual(refs);
    expect(results.empty.attachments).toEqual([]);
    expect(results.empty.external_id).toBeNull();
    expect(
      new Set(results.allKinds.attachments?.map(({ id }) => id)).size,
    ).toBe(5);
    expect(result).toMatchObject({
      reopened: {
        work: {
          history: [
            { event: { kind: "TaskCreated" } },
            { event: { kind: "TaskCreated", task: { attachments: refs } } },
            ...Array.from({ length: 5 }, () => ({
              outcome: "rejected",
              reason: "validation",
            })),
            { event: { kind: "TaskCreated", task: { attachments: [] } } },
          ],
        },
      },
    });
  });

  it("refuses an invalid URI or non-file path atomically even with other valid fields", () => {
    const attachmentError = invalid(
      "Invalid Attachment URI or file path. Check every Attachment and retry.",
    );
    expect(run("attachments")).toMatchObject({
      results: {
        invalid: [
          attachmentError,
          attachmentError,
          attachmentError,
          attachmentError,
          invalid(),
        ],
      },
      reopened: {
        work: {
          tasks: [{ id: "all" }, { id: "blocker" }, { id: "empty" }],
          dependencies: [edge("all", "blocker")],
          projects: [{ name: "Reference" }],
          tags: [],
        },
      },
      wakes: [1, 2, 8],
    });
  });

  it("creates one Version 1 v2 event and calculates MP-1 advice on the resolved edge set", () => {
    const result = run("graph");
    expect(result).toMatchObject({
      results: {
        eight: { version: 1, dependency_warnings: [redundant("eight")] },
        nine: {
          version: 1,
          dependency_warnings: [nineWarning, redundant("nine")],
        },
        thirteen: {
          version: 1,
          dependency_warnings: [redundant("thirteen"), thirteenWarning],
        },
        blockerVersions: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
        initialEdges: [
          edge("b01", "b00"),
          ...blockerIds.slice(0, 8).map((id) => edge("eight", id)),
          ...blockerIds.slice(0, 9).map((id) => edge("nine", id)),
          ...blockerIds.map((id) => edge("thirteen", id)),
        ],
      },
      reopened: {
        work: {
          history: expect.arrayContaining([
            expect.objectContaining({
              seq: 19,
              from_version: null,
              to_version: 1,
              entity_version: 2,
              event: {
                kind: "TaskCreated",
                entity_version: 2,
                occurred_at: instant,
                task: expect.objectContaining({ id: "thirteen", ...rawTask }),
                project: null,
                tags: [],
                series: null,
                dependencies: {
                  added: blockerIds.map((id) => edge("thirteen", id)),
                  removed: [],
                  versions: [],
                },
              },
            }),
          ]),
        },
      },
    });
  });

  it("rejects the unique max-13 request, graph membership and self-cycle without residue", () => {
    const mismatch = (dependent: string, blocker: string) => ({
      ...graphExit,
      code: "dependency_profile_mismatch",
      details: edge(dependent, blocker),
      message:
        "Choose two visible Tasks in the same Profile. Move drops Dependencies; copy creates none.",
    });
    const self = {
      ...graphExit,
      code: "dependency_cycle",
      details: {
        dependent_id: "self",
        blocker_id: "self",
        path: ["self", "self"],
      },
      message: "Remove a Dependency in this loop, then try again.",
    };
    expect(run("graph")).toMatchObject({
      results: {
        above: invalid(),
        duplicate: invalid(),
        missing: mismatch("missing", "unknown"),
        deleted: mismatch("deleted", "gone"),
        foreign: mismatch("cross", "foreign"),
        self,
        allocation: conflict(null),
      },
      reopened: {
        work: {
          projects: [],
          tags: [],
          history: expect.arrayContaining([
            expect.objectContaining({
              seq: 25,
              reason: "dependency_cycle",
              event: expect.objectContaining({
                details: {
                  witness: self,
                  truncated: false,
                  total: JSON.stringify(self).length,
                },
              }),
            }),
          ]),
        },
      },
      graphSpans: [
        "completed",
        "completed",
        "completed",
        "completed",
        "completed",
        "refused",
        "refused",
        "refused",
        "refused",
        "completed",
        "refused",
        "completed",
      ].map((outcome) => ({ outcome, decoded: true })),
    });
  });

  it("decodes Delete preview, fingerprint refusal and confirmation against created edges", () => {
    const fingerprint =
      "b5a9dd3ca4f91f3ddb83ed2523ce8ffe3c1e29dd57471c8974ddee567d302caf";
    const ids = ["b01", "eight", "nine", "thirteen"];
    const removed = ids.map((id) => edge(id, "b00"));
    const versions = ids.map((id) => ({
      id,
      from_version: 1,
      to_version: 2,
      updated_at: instant,
    }));
    const report = {
      dependency_fingerprint: fingerprint,
      removed_dependencies: removed,
      affected_versions: versions,
    };
    expect(run("graph")).toMatchObject({
      results: {
        preview: {
          id: "b00",
          version: 2,
          dry_run: true,
          confirm_from_version: 1,
          ...report,
        },
        mismatched: {
          ...graphExit,
          code: "has_dependencies",
          details: {
            flag: "--with-dependencies",
            task_id: "b00",
            dependencies: removed,
          },
        },
        confirmed: {
          id: "b00",
          version: 2,
          dry_run: false,
          operation_position: { generation: "initial", seq: 28 },
          ...report,
        },
      },
      reopened: {
        work: {
          history: expect.arrayContaining([
            expect.objectContaining({
              seq: 28,
              entity_version: 2,
              event: expect.objectContaining({
                kind: "TaskDeleted",
                entity_version: 2,
                before: expect.objectContaining(rawTask),
                after: expect.objectContaining({
                  entity_version: 1,
                  row_version: 2,
                }),
                dependencies: { added: [], removed, versions },
              }),
            }),
          ]),
        },
      },
    });
  });

  it("rolls back the Task, first edge, new definitions and log when a later edge insert fails", () => {
    expect(run("rollback")).toMatchObject({
      results: {
        failedEdge: {
          kind: "Failed",
          stage: "write",
          cause: "SQLiteError: second edge failed",
        },
        ignoredTask: conflict(null),
        ignoredTag: {
          kind: "Failed",
          stage: "write",
          cause: "Error: Tag projection did not insert one row",
        },
        recovered: { id: "recovered", version: 1, external_id: "try-again" },
      },
      reopened: {
        work: {
          projects: [],
          tags: [],
          dependencies: [],
          tasks: [
            { id: "a", version: 1 },
            { id: "b", version: 1 },
            { id: "recovered", version: 1 },
          ],
          history: [
            { seq: 1, outcome: "committed" },
            { seq: 2, outcome: "committed" },
            {
              seq: 3,
              outcome: "rejected",
              reason: "conflict",
              event: { task_id: "ignore" },
            },
            {
              seq: 4,
              outcome: "committed",
              event: { task: { id: "recovered" } },
            },
          ],
        },
      },
      wakes: [1, 2, 4],
    });
  });

  it("upgrades v3 data and guards each definition write on the pinned Engine", () => {
    expect(run("migration")).toMatchObject({
      results: {
        schema: { user_version: 10 },
        changed: { id: "old", version: 2 },
        guards: Array.from({ length: 6 }, () => "domain writes only"),
        uniqueness: [
          "UNIQUE constraint failed: projects.profile_id, projects.name",
          "UNIQUE constraint failed: tags.profile_id, tags.name",
          "UNIQUE constraint failed: index 'tasks_external_id'",
        ],
      },
      reopened: {
        work: {
          tasks: [
            { id: "old", version: 2 },
            { id: "old-dependent", version: 1 },
          ],
          dependencies: [edge("old-dependent", "old")],
          projects: [{ name: "new" }],
          tags: [{ name: "new" }],
          history: [
            { seq: 1, entity_version: 1 },
            { seq: 2, entity_version: 2 },
            { seq: 3, entity_version: 1 },
          ],
        },
      },
    });
  });

  it("enforces old direct limits and checks Edit visibility and Version before field validation", () => {
    const refused = {
      kind: "Refused",
      reason: "validation",
      result: invalid(),
    };
    expect(run("limits")).toMatchObject({
      results: [
        refused,
        refused,
        refused,
        refused,
        refused,
        refused,
        refused,
        refused,
        { kind: "Committed", result: { title: "valid forward", version: 2 } },
        {
          kind: "Conflict",
          result: conflict(expect.objectContaining({ id: "A", version: 2 })),
        },
        { kind: "Refused", reason: "profile_mismatch" },
        refused,
        refused,
        refused,
        { kind: "Committed", result: { id: "empty-tag-parts", tags: [] } },
      ],
      reopened: {
        work: {
          tasks: [
            { id: "A", version: 2 },
            { id: "empty-tag-parts", version: 1 },
          ],
          projects: [],
          tags: [],
        },
      },
    });
  });
});
