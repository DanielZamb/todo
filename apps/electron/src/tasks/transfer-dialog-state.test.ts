import { expect, it } from "@effect/vitest";
import { HttpRefusal } from "@todo/client-core";
import type { TaskWrite } from "@todo/contract";
import { fixtureTask } from "./task-fixture.ts";
import {
  eligibleDestinations,
  formatTransferFailure,
  hasTransferDrift,
  summarizeTransferPreview,
} from "./transfer-dialog-state.ts";

const task = {
  ...fixtureTask({
    project_id: "proj-1" as never,
    tags: ["tag-1" as never],
    external_id: "ext-99",
  }),
  occurrence: {
    series_id: "series-1" as never,
    index: 1,
    scheduled_at: null,
    due_at: null,
  },
  attachments: [
    {
      id: "att-1" as never,
      kind: "image",
      name: "wireframe.png",
      target: "att/1.png",
      media_type: "image/png",
      size_bytes: 2_048,
      label: null,
    },
  ],
} as unknown as ReturnType<typeof fixtureTask>;

const catalog = {
  projects: [{ id: "proj-1" as never, name: "Launch" }],
  tags: [{ id: "tag-1" as never, name: "urgent" }],
} as never;

it("filters out the active source Profile from destination choices and tracks live drift", () => {
  expect(
    eligibleDestinations(
      [
        { id: "work" as never, name: "Work" },
        { id: "home" as never, name: "Home" },
      ],
      "work" as never,
    ),
  ).toEqual([{ id: "home", name: "Home" }]);

  expect(hasTransferDrift(2 as never, task)).toBe(false);
  expect(
    hasTransferDrift(2 as never, fixtureTask({ version: 3 as never })),
  ).toBe(true);
});

it("summarizes Move and Copy previews including Project, Tags, Occurrence, managed images, and External id", () => {
  const moveSummary = summarizeTransferPreview({
    mode: "move",
    sourceTask: task,
    preview: {
      ...task,
      dry_run: true,
      removed_dependencies: [
        {
          profile_id: task.profile_id,
          dependent_id: task.id,
          blocker_id: "b1" as never,
        },
      ],
    } as unknown as TaskWrite,
    sourceCatalog: catalog,
    destinationName: "Home",
    titleOf: (id) => (id === task.id ? task.title : "Blocker Task"),
  });
  expect(moveSummary).toEqual({
    mode: "move",
    destinationName: "Home",
    projectSummary: 'Project "Launch" resolved by name in Home',
    tagSummary: "Tags (urgent) resolved by name in Home",
    recurrenceDetached: true,
    removedDependencies: [
      {
        key: `${task.id}:b1`,
        dependent: task.title,
        blocker: "Blocker Task",
      },
    ],
    attachmentSummary: "1 attachment(s) carried over",
    externalIdSummary: "Kept on Move (must be unique in destination Profile)",
  });

  const copySummary = summarizeTransferPreview({
    mode: "copy",
    sourceTask: task,
    preview: {
      ...task,
      dry_run: true,
      managed_image_count: 1,
      managed_image_bytes: 2_048,
    } as unknown as TaskWrite,
    sourceCatalog: catalog,
    destinationName: "Home",
    titleOf: (id) => id,
  });
  expect(copySummary.attachmentSummary).toBe(
    "1 attachment(s) (1 managed image(s), 2.0 KB duplicated)",
  );
  expect(copySummary.externalIdSummary).toBe(
    "Cleared on Copy (original Task keeps its External id)",
  );
});

it("formats 409 conflicts and 422 external_id_conflict refusals for Move/Copy", () => {
  const latest = fixtureTask({ version: 8 as never });
  expect(
    formatTransferFailure("move", {
      kind: "outcome",
      outcome: {
        kind: "refused",
        reason: "stale",
        current: latest,
        refusal: new HttpRefusal(409, {
          _tag: "Conflict",
          exit_code: 4,
          exit_meaning: "Conflict",
          latest,
        }),
      },
    }),
  ).toMatchObject({ kind: "conflict", latest });

  expect(
    formatTransferFailure("move", {
      kind: "outcome",
      outcome: {
        kind: "refused",
        reason: "collision",
        current: null,
        refusal: new HttpRefusal(422, {
          _tag: "InvalidTask",
          exit_code: 2,
          exit_meaning: "validation or usage",
          message: '"Home" already has a Task with external id "ext-99".',
          details: { external_id: "ext-99", profile_id: "home" },
        }),
      },
    }),
  ).toEqual({
    kind: "external_id_conflict",
    message: '"Home" already has a Task with external id "ext-99".',
    externalId: "ext-99",
    profileId: "home",
  });
});
