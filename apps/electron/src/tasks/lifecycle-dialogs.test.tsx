import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopSession } from "../App.tsx";
import { DeleteTaskDialog } from "./delete-task-dialog.tsx";
import { fixtureTask } from "./task-fixture.ts";
import { TransferDialog } from "./transfer-dialog.tsx";

const task = fixtureTask();
const snapshot = {
  profile_id: task.profile_id,
  tasks: new Map([[task.id, task]]),
  catalog: {
    profile: { id: task.profile_id, name: "Work" },
    projects: [],
    tags: [],
  },
} as unknown as ProfileSnapshot;

const mockSession = {
  runProfileRequest: async () => ({ kind: "aborted" }),
  submitTaskIntent: () => undefined,
  submitProfileIntent: () => undefined,
} as unknown as DesktopSession;

it("renders DeleteTaskDialog review with incident dependencies, drift banner, and Purge confirmation", () => {
  const reviewHtml = renderToStaticMarkup(
    <DeleteTaskDialog
      target={task}
      liveTask={task}
      snapshot={snapshot}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      initial={{
        phase: "review",
        preview: {
          confirmFromVersion: task.version,
          dependencyFingerprint: "a".repeat(64),
          removedDependencies: [
            { key: "d:b", dependent: "Downstream", blocker: task.title },
          ],
          affectedVersions: [],
          hasDependencies: true,
        },
      }}
    />,
  );
  expect(reviewHtml).toContain('data-testid="delete-task-dialog"');
  expect(reviewHtml).toContain("Downstream depends on Prepare launch notes");
  expect(reviewHtml).not.toMatch(
    /data-testid="delete-confirm"[^>]*disabled=""/,
  );

  const driftedHtml = renderToStaticMarkup(
    <DeleteTaskDialog
      target={task}
      liveTask={fixtureTask({ version: 9 as never })}
      snapshot={snapshot}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      initial={{
        phase: "review",
        preview: {
          confirmFromVersion: task.version,
          dependencyFingerprint: undefined,
          removedDependencies: [],
          affectedVersions: [],
          hasDependencies: false,
        },
      }}
    />,
  );
  expect(driftedHtml).toContain('data-testid="delete-reload"');
  expect(driftedHtml).toMatch(/data-testid="delete-confirm"[^>]*disabled=""/);

  const deletedHtml = renderToStaticMarkup(
    <DeleteTaskDialog
      target={task}
      liveTask={undefined}
      snapshot={snapshot}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      onOpenHistory={() => {}}
      initial={{ phase: "deleted", deletedVersion: 3 as never }}
    />,
  );
  expect(deletedHtml).toContain('data-testid="delete-open-history"');
  expect(deletedHtml).toContain('data-testid="delete-purge-start"');
  expect(deletedHtml).toContain('data-testid="delete-done"');

  const purgeBlockedHtml = renderToStaticMarkup(
    <DeleteTaskDialog
      target={task}
      liveTask={undefined}
      snapshot={snapshot}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      initial={{
        phase: "purge_preview",
        purgeReady: false,
        failure: {
          kind: "snapshot_stopped",
          message:
            "Purge stopped because Snapshot s1 failed integrity verification.",
          snapshotId: "s1",
        },
      }}
    />,
  );
  expect(purgeBlockedHtml).toContain('data-testid="purge-confirm"');
  expect(purgeBlockedHtml).toMatch(
    /data-testid="purge-confirm"[^>]*disabled=""/,
  );
  expect(purgeBlockedHtml).toContain(
    "Snapshot s1 failed integrity verification",
  );

  const requiresDeleteHtml = renderToStaticMarkup(
    <DeleteTaskDialog
      target={task}
      liveTask={undefined}
      snapshot={snapshot}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      initial={{
        phase: "purge_preview",
        purgeReady: false,
        failure: {
          kind: "requires_delete",
          message:
            "This Task is still active. Delete it before purging permanently.",
          latest: fixtureTask({ version: 5 as never, deleted_at: null }),
        },
      }}
    />,
  );
  expect(requiresDeleteHtml).toContain('data-testid="delete-reload"');
  expect(requiresDeleteHtml).toContain("This Task is still active.");
});

it("renders TransferDialog Move/Copy previews, empty destination guard, and Open transferred Task", () => {
  const noDestHtml = renderToStaticMarkup(
    <TransferDialog
      target={{ mode: "move", task }}
      liveTask={task}
      snapshot={snapshot}
      profiles={[{ id: task.profile_id, name: "Work" }]}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      onOpenTransferredTask={() => {}}
    />,
  );
  expect(noDestHtml).toContain("Move Task to Profile");
  expect(noDestHtml).not.toContain("Move task to Profile");
  expect(noDestHtml).toContain(
    "Create another Profile before moving or copying Tasks.",
  );
  expect(noDestHtml).not.toContain('data-testid="transfer-confirm"');

  const previewHtml = renderToStaticMarkup(
    <TransferDialog
      target={{ mode: "copy", task }}
      liveTask={task}
      snapshot={snapshot}
      profiles={[
        { id: task.profile_id, name: "Work" },
        { id: "home" as never, name: "Home" },
      ]}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      onOpenTransferredTask={() => {}}
      initial={{
        destinationId: "home" as never,
        preview: {
          mode: "copy",
          destinationName: "Home",
          projectSummary: "No Project",
          tagSummary: "No Tags",
          recurrenceDetached: false,
          removedDependencies: [],
          attachmentSummary:
            "1 attachment(s) (1 managed image(s), 2.0 KB duplicated)",
          externalIdSummary:
            "Cleared on Copy (original Task keeps its External id)",
        },
      }}
    />,
  );
  expect(previewHtml).toContain('data-testid="transfer-dialog"');
  expect(previewHtml).toContain("Copy Task to Profile");
  expect(previewHtml).toContain(">Copy Task<");
  expect(previewHtml).toContain('class="lifecycle-body"');
  const triggerMatch =
    previewHtml.match(
      /<button[^>]*data-testid="transfer-destination-select"[\s\S]*?<\/button>/,
    )?.[0] ?? "";
  expect(triggerMatch).toContain("m6 9 6 6 6-6");
  expect(triggerMatch).not.toContain("<circle");
  expect(previewHtml).toContain('data-testid="transfer-preview-impact"');
  expect(previewHtml).toContain("1 managed image(s), 2.0 KB duplicated");
  expect(previewHtml).not.toMatch(
    /data-testid="transfer-confirm"[^>]*disabled=""/,
  );

  const settledHtml = renderToStaticMarkup(
    <TransferDialog
      target={{ mode: "move", task }}
      liveTask={undefined}
      snapshot={snapshot}
      profiles={[
        { id: task.profile_id, name: "Work" },
        { id: "home" as never, name: "Home" },
      ]}
      session={mockSession}
      canWrite={true}
      onClose={() => {}}
      onOpenTransferredTask={() => {}}
      initial={{
        settled: {
          mode: "move",
          destinationId: "home" as never,
          destinationName: "Home",
          taskId: task.id,
          title: task.title,
        },
      }}
    />,
  );
  expect(settledHtml).toContain('data-testid="transfer-done"');
  expect(settledHtml).toContain('data-testid="transfer-open-task"');
  expect(settledHtml).toContain("Open in Home");
});
