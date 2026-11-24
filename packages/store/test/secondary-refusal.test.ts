import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import {
  AttachmentId,
  Instant,
  inputLimits,
  ProfileId,
  TagId,
  TaskId,
} from "@todo/domain";
import { Sequence } from "@todo/domain/history";
import { createScratchDirectory } from "../../../scripts/scratch-directory.ts";
import { applyAttachmentGroupInWriter } from "../src/append/attachment-batch.ts";
import { applyAttachmentInWriter } from "../src/append/attachments.ts";
import { appendObservations } from "../src/append/observations.ts";
import { applyRevertInWriter } from "../src/append/revert.ts";
import { applyTransferInWriter } from "../src/append/transfer.ts";
import { managedAttachments } from "../src/attachments/managed-files.ts";
import { authorizationSpans } from "../src/authority/resolve.ts";
import {
  createRefusalDatabase,
  testCredential,
  v,
} from "./refusal-database.ts";

const work = ProfileId.make("work");
const personal = ProfileId.make("personal");
const actor = "secondary-actor";
const t0 = Instant.make("2026-11-21T16:30:00.000Z");
const t1 = Instant.make("2026-11-21T16:31:00.000Z");
const t2 = Instant.make("2026-11-21T16:32:00.000Z");
const t3 = Instant.make("2026-11-21T16:33:00.000Z");
const pngData =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function link(i: number) {
  return { kind: "link" as const, url: `https://example.invalid/${i}` };
}

function legacyAttachment(i: number) {
  return {
    id: AttachmentId.make(`att-${i}`),
    kind: "link" as const,
    url: `https://example.invalid/legacy-${i}`,
    added_at: t0,
  };
}

describe("Q1 secondary store refusal gaps (Revert, attachmentsPerTask, legacy Copy)", () => {
  let env: ReturnType<typeof createRefusalDatabase>;
  let scratch: ReturnType<typeof createScratchDirectory>;

  beforeEach(() => {
    env = createRefusalDatabase(["work", "personal", "refusals"]);
    scratch = createScratchDirectory("todo-m79-secondary-");
  });

  afterEach(() => {
    scratch.remove();
    env.close();
  });

  it("Q1(a): records full TaskReverted v2 + storedWitness on post-clientWrite Revert refusals while keeping invalid_revert 3-key", () => {
    const blocker = TaskId.make("rev-blocker");
    const dependent = TaskId.make("rev-dependent");
    const extTask = TaskId.make("rev-ext");
    const extHolder = TaskId.make("rev-ext-holder");

    for (const [id, title] of [
      [blocker, "Blocker"],
      [dependent, "Dependent"],
      [extHolder, "Holder"],
    ] as const) {
      expect(
        env.runTaskCommand({
          actor,
          profile: work,
          generation: 1,
          occurredAt: t0,
          command: { kind: "CreateTask", id, title },
        }).kind,
      ).toBe("Committed");
    }
    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "CreateTask",
          id: extTask,
          title: "Ext source",
          external_id: "shared-ext",
        },
      }).kind,
    ).toBe("Committed");
    const extEdit = env.runTaskCommand({
      actor,
      profile: work,
      generation: 1,
      occurredAt: t1,
      command: {
        kind: "EditTask",
        id: extTask,
        expectedVersion: v(1),
        changes: { external_id: null },
      },
    });
    expect(extEdit.kind).toBe("Committed");
    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t1,
        command: {
          kind: "EditTask",
          id: extHolder,
          expectedVersion: v(1),
          changes: { external_id: "shared-ext" },
        },
      }).kind,
    ).toBe("Committed");

    // Setup dependency_refused on Revert: D depends on B, cancel B (seq 8), complete D, revert seq 8.
    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "AddDependency",
          dependent_id: dependent,
          blocker_id: blocker,
          expectedVersion: v(1),
        },
      }).kind,
    ).toBe("Committed");
    const cancelBlocker = env.runTaskCommand({
      actor,
      profile: work,
      generation: 1,
      occurredAt: t1,
      command: {
        kind: "TransitionTask",
        id: blocker,
        expectedVersion: v(1),
        action: "cancel",
      },
    });
    expect(cancelBlocker.kind).toBe("Committed");
    if (cancelBlocker.kind !== "Committed") throw new Error("Expected commit");
    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t1,
        command: {
          kind: "TransitionTask",
          id: dependent,
          expectedVersion: v(2),
          action: "complete",
        },
      }).kind,
    ).toBe("Committed");

    // Extra edit on blocker to force resolveInverse conflict on seq cancelBlocker.seq? First test dependency_refused at v(2)!
    const runRevert = (task: TaskId, seq: number, from_version: number) =>
      env.inWriteLease((writer) =>
        applyRevertInWriter(
          writer,
          { credential: testCredential, generation: 1, profile: work, task },
          { from_version: v(from_version), seq: Sequence.make(seq) },
          () => Date.parse(t2),
          t2,
          authorizationSpans(undefined),
          appendObservations(undefined),
        ),
      );

    // 1. invalid_revert (seq belongs to extTask, not blocker) keeps 3-key attempt.
    expect(runRevert(blocker, 4, 2)).toEqual({
      kind: "invalid",
      message: "invalid_revert",
    });

    // 2. external_id_conflict from resolveInverse records full TaskReverted v2.
    expect(runRevert(extTask, 5, 2)).toEqual({
      kind: "invalid",
      message: "external_id_conflict",
    });

    // 3. dependency_refused (blocks_done_task) records full TaskReverted v2 + details: storedWitness!
    const stateBeforeDepRefusal = env.snapshotState();
    const feedBefore = env.readCommittedFeed(work);
    const depRefused = runRevert(blocker, cancelBlocker.seq, 2);
    expect(depRefused).toMatchObject({
      kind: "dependency_refused",
      dependency_error: {
        code: "blocks_done_task",
        details: { task_id: blocker },
      },
    });
    expect(env.snapshotState()).toEqual(stateBeforeDepRefusal);
    expect(env.readCommittedFeed(work).entries).toEqual(feedBefore.entries);

    // 4. resolveInverse conflict (re-editing extHolder removed? Instead revert seq 4 creation when extTask is at v2).
    const conflictRevert = runRevert(extTask, 4, 2);
    expect(conflictRevert).toMatchObject({ kind: "conflict" });

    const blockerHistory = env.readHistory(work, blocker);
    const extHistory = env.readHistory(work, extTask);

    const invalidRow = blockerHistory.find(
      (entry) => entry.reason === "invalid_revert",
    );
    expect(invalidRow?.event).toEqual({
      kind: "TaskAttemptRejected",
      entity_version: 1,
      occurred_at: t2,
      attempted_kind: "TaskReverted",
      task_id: blocker,
      violations: [
        {
          field: "event",
          code: "invalid_revert",
          received: {
            kind: "TaskReverted",
            occurred_at: t2,
            task_id: blocker,
          },
        },
      ],
    });

    const extConflictRow = extHistory.find(
      (entry) => entry.reason === "external_id_conflict",
    );
    expect(extConflictRow?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskReverted",
      task_id: extTask,
      violations: [
        {
          code: "external_id_conflict",
          received: {
            kind: "TaskReverted",
            entity_version: 2,
            occurred_at: t2,
            original_seq: 5,
            tasks: [
              {
                before: { id: extTask, row_version: 2 },
                after: {
                  id: extTask,
                  row_version: 3,
                  external_id: "shared-ext",
                },
              },
            ],
            series: [],
            dependencies: { added: [], removed: [], versions: [] },
          },
        },
      ],
    });

    const blocksDoneRow = blockerHistory.find(
      (entry) => entry.reason === "blocks_done_task",
    );
    expect(blocksDoneRow?.event).toMatchObject({
      kind: "TaskAttemptRejected",
      attempted_kind: "TaskReverted",
      task_id: blocker,
      details: {
        truncated: false,
        witness: {
          code: "blocks_done_task",
          details: {
            task_id: blocker,
            done_dependents: [
              { id: dependent, entity_version: 1, row_version: 3 },
            ],
          },
        },
      },
      violations: [
        {
          code: "blocks_done_task",
          received: {
            kind: "TaskReverted",
            entity_version: 2,
            occurred_at: t2,
            original_seq: cancelBlocker.seq,
            tasks: [
              {
                before: { id: blocker, status: "cancelled", row_version: 2 },
                after: { id: blocker, status: "open", row_version: 3 },
              },
            ],
            series: [],
            dependencies: { added: [], removed: [], versions: [] },
          },
        },
      ],
    });

    const inverseConflictRow = extHistory.find(
      (entry) =>
        entry.reason === "conflict" &&
        entry.event.kind === "TaskAttemptRejected" &&
        typeof entry.event.violations[0]?.received === "object" &&
        entry.event.violations[0]?.received !== null &&
        "original_seq" in entry.event.violations[0].received,
    );
    expect(inverseConflictRow?.event).toMatchObject({
      violations: [
        {
          code: "conflict",
          received: {
            kind: "TaskReverted",
            entity_version: 2,
            occurred_at: t2,
            original_seq: 4,
            tasks: [
              {
                before: { id: extTask, row_version: 1 },
                after: { id: extTask, row_version: 2, deleted_at: t2 },
              },
            ],
          },
        },
      ],
    });
  });

  it("Q1(b): enforces cumulative 100 attachmentsPerTask cap on attach, upload, and attachMany while leaving detach/label and unchanged intact", () => {
    const tFull = TaskId.make("att-99");
    const tLegacy = TaskId.make("att-legacy-101");
    const files = managedAttachments(
      join(scratch.path, "todo.db"),
      join(scratch.path, "attachments"),
    );

    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "CreateTask",
          id: tFull,
          title: "99 links",
          attachments: Array.from(
            { length: inputLimits.attachmentsPerTask - 1 },
            (_, i) => link(i),
          ),
        },
      }).kind,
    ).toBe("Committed");

    const attachOne = (
      task: TaskId,
      command: Parameters<typeof applyAttachmentInWriter>[3],
    ) => {
      let remove: (() => void) | undefined;
      try {
        return env.inWriteLease((writer) =>
          applyAttachmentInWriter(
            writer,
            files,
            { credential: testCredential, generation: 1, profile: work, task },
            command,
            Date.parse(t1),
            authorizationSpans(undefined),
            appendObservations(undefined),
            (fn) => {
              remove = fn;
            },
          ),
        );
      } catch (err) {
        remove?.();
        throw err;
      }
    };

    const runGroup = (raw: unknown) =>
      env.inWriteLease((writer) =>
        applyAttachmentGroupInWriter(
          writer,
          { credential: testCredential, profile: work },
          1,
          raw as Parameters<typeof applyAttachmentGroupInWriter>[3],
          () => Date.parse(t2),
          authorizationSpans(undefined),
          appendObservations(undefined),
        ),
      );

    // 1. attachMany with 99 + 2 new items refuses atomically with 0 attached.
    const batchTooMany = runGroup({
      task_id: tFull,
      from_version: 1,
      attachments: [link(100), link(101)],
    });
    expect(batchTooMany).toMatchObject({
      kind: "invalid_reference",
      task_id: tFull,
      current_version: 1,
    });

    // 2. 100th single attach succeeds (version -> 2).
    const hundredth = attachOne(tFull, {
      kind: "attach",
      input: { from_version: v(1), location: link(100) },
    });
    expect(hundredth.kind).toBe("committed");

    // 3. 101st single attach refuses with validation + AttachmentAdded event.
    const overAttach = attachOne(tFull, {
      kind: "attach",
      input: { from_version: v(2), location: link(101) },
    });
    expect(overAttach).toEqual({ kind: "rejected", reason: "validation" });

    // 4. 101st single upload refuses with validation + leaves zero files in attachments root.
    const overUpload = attachOne(tFull, {
      kind: "upload",
      input: { from_version: v(2), mime_type: "image/png", data: pngData },
    });
    expect(overUpload).toEqual({ kind: "rejected", reason: "validation" });
    expect(
      readdirSync(files.root, { recursive: true, encoding: "utf8" }).filter(
        (entry) => entry.endsWith(".png"),
      ),
    ).toEqual([]);

    // 5. attachMany duplicate-only on 100-attachment Task returns unchanged with zero error.
    const dupBatch = runGroup({
      task_id: tFull,
      from_version: 2,
      attachments: [link(0)],
    });
    expect(dupBatch).toMatchObject({
      kind: "unchanged",
      task_id: tFull,
      attached: 0,
    });

    // 6. Legacy 101-attachment Task allows label and detach.
    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t0,
        command: { kind: "CreateTask", id: tLegacy, title: "Legacy 101" },
      }).kind,
    ).toBe("Committed");
    const legacyList = Array.from(
      { length: inputLimits.attachmentsPerTask + 1 },
      (_, i) => legacyAttachment(i),
    );
    env.inWriteLease((writer) => {
      const [row] = writer.all(
        "SELECT payload FROM tasks WHERE id = ?",
        tLegacy,
      ) as [{ payload: string }];
      const parsed = JSON.parse(row.payload) as Record<string, unknown>;
      writer.run(
        "UPDATE tasks SET payload = ? WHERE id = ?",
        JSON.stringify({ ...parsed, attachments: legacyList }),
        tLegacy,
      );
    });
    expect(
      attachOne(tLegacy, {
        kind: "label",
        input: {
          from_version: v(1),
          attachment_id: AttachmentId.make("att-0"),
          label: "Labeled",
        },
      }).kind,
    ).toBe("committed");
    expect(
      attachOne(tLegacy, {
        kind: "detach",
        input: {
          from_version: v(2),
          attachment_id: AttachmentId.make("att-0"),
        },
      }).kind,
    ).toBe("committed");

    const hist = env.readHistory(work, tFull);
    expect(
      hist
        .filter((entry) => entry.reason === "validation")
        .map((entry) => entry.event),
    ).toMatchObject([
      {
        kind: "TaskAttemptRejected",
        attempted_kind: "AttachmentAdded",
        violations: [
          { code: "validation", received: { kind: "AttachmentAdded" } },
        ],
      },
      {
        kind: "TaskAttemptRejected",
        attempted_kind: "AttachmentAdded",
        violations: [
          {
            code: "validation",
            received: {
              kind: "AttachmentAdded",
              before: { id: tFull, row_version: 2 },
              after: { id: tFull, row_version: 3 },
            },
          },
        ],
      },
      {
        kind: "TaskAttemptRejected",
        attempted_kind: "AttachmentAdded",
        violations: [
          {
            code: "validation",
            received: {
              kind: "AttachmentAdded",
              before: { id: tFull, row_version: 2 },
              after: { id: tFull, row_version: 3 },
            },
          },
        ],
      },
    ]);
  });

  it("Q1(c): refuses legacy over-limit Copy in destination Profile with from_version: null, full TaskCreated + copied_from, and cleans up files", () => {
    const overTags = TaskId.make("legacy-tags");
    const overAtts = TaskId.make("legacy-atts");
    const files = managedAttachments(
      join(scratch.path, "todo.db"),
      join(scratch.path, "attachments"),
    );

    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "CreateTask",
          id: overTags,
          title: "Legacy 101 tags",
        },
      }).kind,
    ).toBe("Committed");
    expect(
      env.runTaskCommand({
        actor,
        profile: work,
        generation: 1,
        occurredAt: t0,
        command: {
          kind: "CreateTask",
          id: overAtts,
          title: "Legacy 101 atts",
        },
      }).kind,
    ).toBe("Committed");

    // Seed 101 tags & 101 attachments (including 1 managed image) on legacy tasks in work.
    const tagIds: TagId[] = [];
    env.inWriteLease((writer) => {
      for (let i = 0; i < inputLimits.tagsPerTask + 1; i++) {
        const tagId = TagId.make(`legacy-tag-${i}`);
        tagIds.push(tagId);
        writer.run(
          "INSERT INTO tags(id, profile_id, name) VALUES (?, ?, ?)",
          tagId,
          work,
          `legacy-tag-${i}`,
        );
      }
      const [rowTags] = writer.all(
        "SELECT payload FROM tasks WHERE id = ?",
        overTags,
      ) as [{ payload: string }];
      writer.run(
        "UPDATE tasks SET payload = ? WHERE id = ?",
        JSON.stringify({
          ...(JSON.parse(rowTags.payload) as Record<string, unknown>),
          tags: tagIds,
        }),
        overTags,
      );

      const managedId = AttachmentId.make("att-managed");
      const writtenImage = files.write({
        id: managedId,
        profile: work,
        task: overAtts,
        bytes: Buffer.from(pngData, "base64"),
        mime: "image/png",
      });
      const atts = [
        {
          id: managedId,
          kind: "image" as const,
          path: writtenImage.path,
          byte_size: Buffer.from(pngData, "base64").length,
          added_at: t0,
        },
        ...Array.from({ length: inputLimits.attachmentsPerTask }, (_, i) =>
          legacyAttachment(i),
        ),
      ];
      const [rowAtts] = writer.all(
        "SELECT payload FROM tasks WHERE id = ?",
        overAtts,
      ) as [{ payload: string }];
      writer.run(
        "UPDATE tasks SET payload = ? WHERE id = ?",
        JSON.stringify({
          ...(JSON.parse(rowAtts.payload) as Record<string, unknown>),
          attachments: atts,
        }),
        overAtts,
      );
    });

    const sourceOpCountBefore = env
      .readAllOpLog()
      .filter((entry) => entry.profile === work).length;
    const feedBeforeWork = env.readCommittedFeed(work);
    const feedBeforePersonal = env.readCommittedFeed(personal);

    const runCopy = (task: TaskId) => {
      const createdFiles: (() => void)[] = [];
      return env.inWriteLease((writer) =>
        applyTransferInWriter(
          writer,
          files,
          false,
          { credential: testCredential, generation: 1, profile: work, task },
          "copy",
          { from_version: v(1), destination_profile: personal },
          () => Date.parse(t3),
          t3,
          authorizationSpans(undefined),
          appendObservations(undefined),
          createdFiles,
        ),
      );
    };

    expect(runCopy(overTags)).toEqual({
      kind: "invalid",
      message: "validation",
    });
    expect(runCopy(overAtts)).toEqual({
      kind: "invalid",
      message: "validation",
    });

    // Zero new op_log rows in source ("work") & zero new tasks/projects/tags in destination ("personal").
    expect(
      env.readAllOpLog().filter((entry) => entry.profile === work).length,
    ).toBe(sourceOpCountBefore);
    expect(env.readCommittedFeed(work).entries).toEqual(feedBeforeWork.entries);
    expect(env.readCommittedFeed(personal).entries).toEqual(
      feedBeforePersonal.entries,
    );
    expect(
      env.inReadLease((lease) => ({
        tasks: lease.all("SELECT id FROM tasks WHERE profile_id = ?", personal),
        tags: lease.all("SELECT id FROM tags WHERE profile_id = ?", personal),
      })),
    ).toEqual({ tasks: [], tags: [] });

    // Only the original managed PNG in work exists; the copy's PNG in personal was cleaned up!
    const allPngs = readdirSync(files.root, {
      recursive: true,
      encoding: "utf8",
    }).filter((entry) => entry.endsWith(".png"));
    expect(allPngs).toHaveLength(1);

    // Destination ("personal") holds both TaskAttemptRejected entries with from_version: null & full TaskCreated + copied_from.
    const personalRows = env
      .readAllOpLog()
      .filter((entry) => entry.profile === personal);
    expect(personalRows).toHaveLength(2);
    for (const [index, sourceId] of [overTags, overAtts].entries()) {
      const entry = personalRows[index];
      expect(entry).toMatchObject({
        profile: personal,
        from_version: null,
        to_version: null,
        outcome: "rejected",
        reason: "validation",
        event: {
          kind: "TaskAttemptRejected",
          attempted_kind: "TaskCreated",
          task_id: expect.not.stringMatching(new RegExp(`^${sourceId}$`)),
          violations: [
            {
              code: "validation",
              received: {
                kind: "TaskCreated",
                entity_version: 1,
                occurred_at: t3,
                task: { profile_id: personal, row_version: 1 },
                series: null,
                copied_from: {
                  profile_id: work,
                  profile_name: work,
                  source_task_id: sourceId,
                },
              },
            },
          ],
        },
      });
    }
  });
});
