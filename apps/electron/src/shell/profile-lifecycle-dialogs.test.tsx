import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { SignIn } from "../session/access.tsx";
import type {
  Profile,
  ProfileDeletionReport,
  ProfileId,
} from "../session/session-profiles.ts";
import type { Task } from "../tasks/commands.ts";
import { DiscoveryDialog } from "./discovery-dialog.tsx";
import { ProfileCreateDialog } from "./profile-create-dialog.tsx";
import {
  canRetryProfileDelete,
  dispatchProfileDeleteRetry,
  ProfileDeleteDialog,
  runProfileDeletePreviewEffect,
  settleProfileDeleteOutcome,
} from "./profile-delete-dialog.tsx";
import { profileNavigationActions } from "./profile-lifecycle-dialogs.tsx";

const fakeSession = {
  previewDeleteProfile: vi.fn(),
  deleteProfile: vi.fn(),
  lookupTasks: vi.fn(),
  refreshProfiles: vi.fn(),
} as unknown as DesktopSession;

const fakeBridge: Pick<DesktopBridge, "copyText" | "provisioning"> = {
  copyText: vi.fn(async () => {}),
  provisioning: {
    initialize: vi.fn(),
  },
};

describe("DiscoveryDialog SSR & offline states", () => {
  it("renders lookup matches, expanded details (without synthetic status), and retry alert", () => {
    const html = renderToStaticMarkup(
      <DiscoveryDialog
        open
        session={fakeSession}
        bridge={fakeBridge}
        canWrite
        onClose={vi.fn()}
        onOpenTask={vi.fn()}
        initial={{
          query: "a1b2",
          searched: true,
          expandedKey: "p-1:t-1",
          error: "Temporary lookup failure",
          canRetry: true,
          matches: [
            {
              profile: { id: "p-1" as ProfileId, name: "Work" },
              task_id: "t-1" as Task["id"],
              title: "Review release notes",
              project: "Launch",
            },
          ],
        }}
      />,
    );

    expect(html).toContain('data-testid="discovery-dialog"');
    expect(html).toContain("Review release notes");
    expect(html).toContain("Profile: Work");
    expect(html).toContain("Project: Launch");
    expect(html).toContain('data-testid="discovery-details"');
    expect(html).toContain('data-testid="discovery-retry"');
    expect(html).toContain("Open in Work");
    expect(html).toContain("Hide details");
    const submitWithMatches =
      html.match(
        /<button[^>]*data-testid="discovery-search-submit"[^>]*>/,
      )?.[0] ?? "";
    expect(submitWithMatches).toContain('data-variant="outline"');
    const openMatchButton =
      html.match(/<button[^>]*data-testid="discovery-open"[^>]*>/)?.[0] ?? "";
    expect(openMatchButton).toContain('data-variant="solid"');
  });

  it("shows offline notice, keeps solid primary Find Task before results, and disables Find Task when canWrite is false", () => {
    const html = renderToStaticMarkup(
      <DiscoveryDialog
        open
        session={fakeSession}
        bridge={fakeBridge}
        canWrite={false}
        onClose={vi.fn()}
        onOpenTask={vi.fn()}
      />,
    );

    expect(html).toContain("Offline (read only)");
    const initialSubmit =
      html.match(
        /<button[^>]*data-testid="discovery-search-submit"[^>]*>/,
      )?.[0] ?? "";
    expect(initialSubmit).toContain('data-variant="solid"');
    expect(html).toMatch(
      /data-testid="discovery-search-submit"[^>]*disabled|disabled[^>]*data-testid="discovery-search-submit"/,
    );
  });
});

describe("ProfileDeleteDialog SSR, offline & preview effect", () => {
  const target: Profile = { id: "p-work" as ProfileId, name: "Work" };

  it("never gets stuck loading when mounted offline without initial state", () => {
    const html = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite={false}
        onClose={vi.fn()}
      />,
    );

    expect(html).toContain('data-testid="profile-delete-dialog"');
    expect(html).toContain("Offline (read only)");
    expect(html).not.toContain("Checking Profile deletion impact…");
    expect(html).toMatch(
      /data-testid="profile-delete-confirm"[^>]*disabled|disabled[^>]*data-testid="profile-delete-confirm"/,
    );
  });

  it("runs preview only when online and clears loading + aborts signal cleanly", () => {
    const loadPreview = vi.fn();
    const clearLoading = vi.fn();
    let capturedSignal: AbortSignal | undefined;
    loadPreview.mockImplementation((signal: AbortSignal) => {
      capturedSignal = signal;
    });

    const cleanupOnline = runProfileDeletePreviewEffect({
      open: true,
      hasInitial: false,
      canWrite: true,
      loadPreview,
      clearLoading,
    });
    expect(loadPreview).toHaveBeenCalledTimes(1);
    expect(clearLoading).not.toHaveBeenCalled();
    expect(capturedSignal?.aborted).toBe(false);
    cleanupOnline();
    expect(capturedSignal?.aborted).toBe(true);

    loadPreview.mockClear();
    runProfileDeletePreviewEffect({
      open: true,
      hasInitial: false,
      canWrite: false,
      loadPreview,
      clearLoading,
    });
    expect(loadPreview).not.toHaveBeenCalled();
    expect(clearLoading).toHaveBeenCalledTimes(1);
  });

  it("requires Delete Tasks too checkbox when tasks exist and enables Confirm once checked", () => {
    const uncheckedHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "error",
          requiresTasks: true,
          withTasksChecked: false,
          error: "Profile contains 2 Tasks.",
        }}
      />,
    );
    expect(uncheckedHtml).toContain('data-testid="profile-delete-with-tasks"');
    expect(uncheckedHtml).toMatch(
      /data-testid="profile-delete-confirm"[^>]*disabled|disabled[^>]*data-testid="profile-delete-confirm"/,
    );

    const previewReport: ProfileDeletionReport = {
      generated_at:
        "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
      profile: {
        id: "p-work" as ProfileId,
        name: "Work",
        created_at:
          "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
        updated_at:
          "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
      } as ProfileDeletionReport["profile"],
      dry_run: true,
      tasks_affected: 2,
      sessions_revoked: 0,
      access_tokens_revoked: 1,
    };

    const previewUncheckedHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "ready",
          requiresTasks: true,
          withTasksChecked: false,
          preview: previewReport,
        }}
      />,
    );
    expect(previewUncheckedHtml).toMatch(
      /data-testid="profile-delete-confirm"[^>]*disabled|disabled[^>]*data-testid="profile-delete-confirm"/,
    );

    const checkedHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "ready",
          requiresTasks: true,
          withTasksChecked: true,
          preview: previewReport,
        }}
      />,
    );
    const confirmMatch = checkedHtml.match(
      /<button[^>]*data-testid="profile-delete-confirm"[^>]*>/,
    );
    expect(confirmMatch?.[0]).toBeTruthy();
    expect(confirmMatch?.[0]).not.toContain("disabled");
  });

  it("disables Confirm on non-retryable refusal and shows Retry + Done states", () => {
    const blockedHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "error",
          requiresTasks: false,
          retryable: false,
          error: "The last remaining Profile cannot be deleted.",
        }}
      />,
    );
    expect(blockedHtml).toContain('data-testid="profile-delete-error"');
    expect(blockedHtml).toMatch(
      /data-testid="profile-delete-confirm"[^>]*disabled|disabled[^>]*data-testid="profile-delete-confirm"/,
    );

    const retryHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "error",
          requiresTasks: false,
          retryable: true,
          error: "Network error",
        }}
      />,
    );
    expect(retryHtml).toContain('data-testid="profile-delete-retry"');
    const retryBtnMatch = retryHtml.match(
      /<button[^>]*data-testid="profile-delete-retry"[^>]*>/,
    );
    expect(retryBtnMatch?.[0]).toBeTruthy();
    expect(retryBtnMatch?.[0]).not.toContain("disabled");
    expect(retryHtml).toMatch(
      /data-testid="profile-delete-confirm"[^>]*disabled|disabled[^>]*data-testid="profile-delete-confirm"/,
    );

    const retryRequiresTasksUncheckedHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "error",
          requiresTasks: true,
          withTasksChecked: false,
          retryable: true,
          error: "Delete attempt timed out",
        }}
      />,
    );
    expect(retryRequiresTasksUncheckedHtml).toMatch(
      /data-testid="profile-delete-retry"[^>]*disabled|disabled[^>]*data-testid="profile-delete-retry"/,
    );

    const retryRequiresTasksCheckedHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "error",
          requiresTasks: true,
          withTasksChecked: true,
          retryable: true,
          error: "Delete attempt timed out",
        }}
      />,
    );
    const retryEnabledMatch = retryRequiresTasksCheckedHtml.match(
      /<button[^>]*data-testid="profile-delete-retry"[^>]*>/,
    );
    expect(retryEnabledMatch?.[0]).toBeTruthy();
    expect(retryEnabledMatch?.[0]).not.toContain("disabled");

    const deletedHtml = renderToStaticMarkup(
      <ProfileDeleteDialog
        target={target}
        session={fakeSession}
        canWrite
        onClose={vi.fn()}
        initial={{
          status: "ready",
          deletedReport: {
            generated_at:
              "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
            profile: {
              id: "p-work" as ProfileId,
              name: "Work",
              created_at:
                "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
              updated_at:
                "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
            } as ProfileDeletionReport["profile"],
            dry_run: false,
            tasks_affected: 2,
            sessions_revoked: 0,
            access_tokens_revoked: 1,
          },
        }}
      />,
    );
    expect(deletedHtml).toContain("Profile deleted");
    expect(deletedHtml).toContain('data-testid="profile-delete-summary"');
    expect(deletedHtml).toContain('data-testid="profile-delete-done"');
    expect(deletedHtml).not.toContain('data-testid="profile-delete-confirm"');
  });

  it("gates and routes Profile delete retries without stray confirm/abort calls", () => {
    expect(
      canRetryProfileDelete({
        canWrite: true,
        busy: false,
        requiresTasks: true,
        withTasksChecked: false,
      }),
    ).toBe(false);
    expect(
      canRetryProfileDelete({
        canWrite: true,
        busy: false,
        requiresTasks: true,
        withTasksChecked: true,
      }),
    ).toBe(true);

    const recordRetry = vi.fn();
    const reloadPreview = vi.fn();
    const retryConfirmDelete = vi.fn();

    expect(
      dispatchProfileDeleteRetry({
        hasTarget: true,
        canWrite: true,
        busy: false,
        previewLoaded: false,
        requiresTasks: true,
        withTasksChecked: false,
        recordRetry,
        reloadPreview,
        retryConfirmDelete,
      }),
    ).toBe("ignored");
    expect(recordRetry).not.toHaveBeenCalled();
    expect(reloadPreview).not.toHaveBeenCalled();
    expect(retryConfirmDelete).not.toHaveBeenCalled();

    expect(
      dispatchProfileDeleteRetry({
        hasTarget: true,
        canWrite: true,
        busy: false,
        previewLoaded: false,
        requiresTasks: false,
        withTasksChecked: false,
        recordRetry,
        reloadPreview,
        retryConfirmDelete,
      }),
    ).toBe("preview");
    expect(recordRetry).toHaveBeenCalledTimes(1);
    expect(reloadPreview).toHaveBeenCalledTimes(1);
    expect(retryConfirmDelete).not.toHaveBeenCalled();

    recordRetry.mockClear();
    reloadPreview.mockClear();
    retryConfirmDelete.mockClear();

    expect(
      dispatchProfileDeleteRetry({
        hasTarget: true,
        canWrite: true,
        busy: false,
        previewLoaded: true,
        requiresTasks: true,
        withTasksChecked: true,
        recordRetry,
        reloadPreview,
        retryConfirmDelete,
      }),
    ).toBe("confirm");
    expect(recordRetry).toHaveBeenCalledTimes(1);
    expect(retryConfirmDelete).toHaveBeenCalledTimes(1);
    expect(reloadPreview).not.toHaveBeenCalled();
  });
});

describe("ProfileCreateDialog & SignIn first-run SSR", () => {
  it("renders ProfileCreateDialog form, offline state, and error alert", () => {
    const html = renderToStaticMarkup(
      <ProfileCreateDialog
        open
        profiles={[]}
        bridge={fakeBridge}
        session={fakeSession}
        canWrite={false}
        onClose={vi.fn()}
        onSwitchProfile={vi.fn()}
        initial={{
          name: "Personal",
          error: "Offline error",
        }}
      />,
    );

    expect(html).toContain('data-testid="profile-create-dialog"');
    expect(html).toContain("Offline (read only)");
    expect(html).toContain("Offline error");
    expect(html).toMatch(
      /data-testid="profile-create-submit"[^>]*disabled|disabled[^>]*data-testid="profile-create-submit"/,
    );
  });

  it("renders owner setup button on SignIn only when onInitializeOwner is provided", () => {
    const withoutSetup = renderToStaticMarkup(
      <SignIn busy={undefined} error={undefined} submit={vi.fn()} />,
    );
    expect(withoutSetup).not.toContain('data-testid="owner-setup-open"');

    const withSetup = renderToStaticMarkup(
      <SignIn
        busy={undefined}
        error={undefined}
        submit={vi.fn()}
        onInitializeOwner={async () => ({ ok: true })}
      />,
    );
    expect(withSetup).toContain('data-testid="owner-setup-open"');

    const withError = renderToStaticMarkup(
      <SignIn
        busy={undefined}
        error="Wrong passphrase"
        submit={vi.fn()}
        onInitializeOwner={async () => ({ ok: true })}
      />,
    );
    expect(withError).toContain('role="alert"');
    expect(withError).toContain("Wrong passphrase");
    expect(withoutSetup).not.toContain('role="alert"');
  });

  it("commits completed delete interaction even if active Profile switch aborts/unmounts dialog", () => {
    const end = vi.fn();
    const resultCommitted = vi.fn();
    const markDeleted = vi.fn();
    const setBusy = vi.fn();
    const setDeletedReport = vi.fn();
    const applyError = vi.fn();
    const report: ProfileDeletionReport = {
      generated_at:
        "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
      profile: {
        id: "p-work" as ProfileId,
        name: "Work",
        created_at:
          "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
        updated_at:
          "2026-01-01T00:00:00.000Z" as ProfileDeletionReport["generated_at"],
      } as ProfileDeletionReport["profile"],
      dry_run: false,
      tasks_affected: 1,
      sessions_revoked: 0,
      access_tokens_revoked: 0,
    };

    settleProfileDeleteOutcome({
      result: { kind: "ok", value: report },
      aborted: true,
      mounted: false,
      interaction: { end, resultCommitted } as never,
      markDeleted,
      setBusy,
      setDeletedReport,
      applyError,
    });
    expect(markDeleted).toHaveBeenCalledTimes(1);
    expect(resultCommitted).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "completed" }),
    );
    expect(end).toHaveBeenCalledWith("completed");
    expect(setBusy).not.toHaveBeenCalled();
    expect(setDeletedReport).not.toHaveBeenCalled();
    expect(applyError).not.toHaveBeenCalled();
  });

  it("places Profiles and Projects above Find Task across Profiles in profile navigation actions", () => {
    const actions = profileNavigationActions({
      canWrite: true,
      hasProvisioning: true,
      onOpenProfilesProjects: () => {},
      onOpenDiscovery: () => {},
      onOpenCreateProfile: () => {},
    });
    expect(actions.map((a) => a.name)).toEqual([
      "Profiles and Projects",
      "Find Task across Profiles…",
      "New Profile…",
    ]);
  });
});
