import type { InteractionCategory } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type {
  SnapshotManifest,
  SnapshotPruneReport,
  SnapshotRestoreReport,
} from "../session/session-snapshots.ts";
import { commitLayout, inputKind, type ShellProfiler } from "./interaction.ts";
import {
  SnapshotCreateForm,
  SnapshotDetailCard,
  SnapshotListView,
  SnapshotPruneDialog,
  SnapshotRestoreDialog,
} from "./snapshot-dialogs.tsx";
import { snapshotInteraction } from "./snapshot-interactions.ts";
import {
  dismissRestoreDialog,
  formatSnapshotTimestamp,
  normalizeSnapshotReason,
  type SnapshotSettingsInitialState,
  snapshotErrorMessage,
  sortSnapshotsNewestFirst,
} from "./snapshot-state.ts";
import { useSnapshotReveal } from "./use-snapshot-reveal.ts";
import "./snapshot-settings.css";

export type { SnapshotSettingsInitialState };

export function SnapshotSettings({
  session,
  bridge,
  profiler,
  canWrite,
  generation,
  compact = false,
  initial,
}: {
  readonly session: DesktopSession;
  readonly bridge?: Pick<DesktopBridge, "desktop">;
  readonly profiler?: ShellProfiler;
  readonly canWrite: boolean;
  readonly generation?: string;
  readonly compact?: boolean;
  readonly initial?: SnapshotSettingsInitialState;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    () =>
      initial?.status ??
      (typeof (session as { listSnapshots?: unknown }).listSnapshots ===
      "function"
        ? "loading"
        : "ready"),
  );
  const [snapshots, setSnapshots] = useState<readonly SnapshotManifest[]>(() =>
    sortSnapshotsNewestFirst(initial?.snapshots ?? []),
  );
  const [lastSnapshotAt, setLastSnapshotAt] = useState<string | null>(
    () => initial?.lastSnapshotAt ?? null,
  );
  const [error, setError] = useState<string | undefined>(() => initial?.error);
  const [forbidden, setForbidden] = useState(() => initial?.forbidden ?? false);
  const [notice, setNotice] = useState<string | undefined>(
    () => initial?.notice,
  );

  const [reasonDraft, setReasonDraft] = useState(
    () => initial?.reasonDraft ?? "",
  );
  const [reasonError, setReasonError] = useState<string | undefined>(
    () => initial?.reasonError,
  );
  const [creating, setCreating] = useState(false);

  const [detail, setDetail] = useState<SnapshotManifest | undefined>(
    () => initial?.detail,
  );
  const [loadingDetailId, setLoadingDetailId] = useState<string>();

  const [restoreTarget, setRestoreTarget] = useState<
    SnapshotManifest | undefined
  >(() => initial?.restoreTarget);
  const [restorePreview, setRestorePreview] = useState<
    SnapshotRestoreReport | undefined
  >(() => initial?.restorePreview);
  const [restoreResult, setRestoreResult] = useState<
    SnapshotRestoreReport | undefined
  >(() => initial?.restoreResult);
  const [restoreBusy, setRestoreBusy] = useState(
    () => initial?.restoreBusy ?? false,
  );
  const [restoreError, setRestoreError] = useState<string | undefined>(
    () => initial?.restoreError,
  );

  const [pruneOpen, setPruneOpen] = useState(() => initial?.pruneOpen ?? false);
  const [prunePreview, setPrunePreview] = useState<
    SnapshotPruneReport | undefined
  >(() => initial?.prunePreview);
  const [pruneResult, setPruneResult] = useState<
    SnapshotPruneReport | undefined
  >(() => initial?.pruneResult);
  const [pruneBusy, setPruneBusy] = useState(() => initial?.pruneBusy ?? false);
  const [pruneError, setPruneError] = useState<string | undefined>(
    () => initial?.pruneError,
  );

  const mountedRef = useRef(true);
  const surfaceRef = useRef<HTMLElement>(null);
  const listControllerRef = useRef<AbortController | null>(null);
  const actionControllerRef = useRef<AbortController | null>(null);
  const initialSeededRef = useRef(
    initial?.status === "ready" || initial?.status === "error",
  );
  const loadedGenerationRef = useRef<string | undefined>(undefined);
  const startListLoadRef = useRef<() => void>(() => {});
  const reveal = useSnapshotReveal({
    desktop: bridge?.desktop,
    profiler,
    compact,
    generation,
    surfaceRef,
  });

  function startI26(category: InteractionCategory, event: Event | undefined) {
    return profiler?.startInteraction(category, {
      input_kind: inputKind(event),
      mode: compact ? "compact" : "full",
    });
  }

  async function refreshList(mode: "list" | "retry", event: Event | undefined) {
    const listSnapshots = session.listSnapshots;
    if (!listSnapshots) return;

    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    const interaction = startI26(
      mode === "retry"
        ? snapshotInteraction.retrySnapshots
        : snapshotInteraction.listSnapshots,
      event,
    );

    setStatus("loading");
    setError(undefined);

    const res = await listSnapshots({ signal: controller.signal });
    if (
      controller.signal.aborted ||
      !mountedRef.current ||
      res.kind === "aborted"
    ) {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      setForbidden(res.kind === "forbidden");
      setError(snapshotErrorMessage(res));
      setStatus("error");
      commitLayout(interaction, "failed");
      return;
    }

    setForbidden(false);
    setSnapshots(sortSnapshotsNewestFirst(res.value.snapshots));
    setLastSnapshotAt(res.value.last_snapshot_at);
    setStatus("ready");
    commitLayout(interaction, "completed");
  }

  startListLoadRef.current = () => {
    void refreshList("list", undefined);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      listControllerRef.current?.abort();
      actionControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!session.listSnapshots) return;
    if (initialSeededRef.current) {
      initialSeededRef.current = false;
      loadedGenerationRef.current = generation;
      return;
    }
    loadedGenerationRef.current = generation;
    startListLoadRef.current();
  }, [generation, session]);

  const busy =
    creating || restoreBusy || pruneBusy || loadingDetailId !== undefined;
  const adminDisabled = !canWrite || forbidden || busy;

  async function handleCreate(event: Event | undefined) {
    if (adminDisabled || !session.createSnapshot) return;
    const normalized = normalizeSnapshotReason(reasonDraft);
    if (!normalized.ok) {
      setReasonError(normalized.error);
      return;
    }
    setReasonError(undefined);
    setError(undefined);
    setNotice(undefined);

    actionControllerRef.current?.abort();
    const controller = new AbortController();
    actionControllerRef.current = controller;
    const interaction = startI26(snapshotInteraction.createSnapshot, event);
    setCreating(true);

    const res = await session.createSnapshot(normalized.reason, {
      signal: controller.signal,
    });
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setCreating(false);
    if (res.kind === "aborted") {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      if (res.kind === "forbidden") setForbidden(true);
      setError(snapshotErrorMessage(res));
      commitLayout(interaction, "failed");
      return;
    }

    setReasonDraft("");
    setDetail(res.value);
    setNotice(`Created Snapshot "${res.value.reason}".`);
    commitLayout(interaction, "completed");
    void refreshList("list", undefined);
  }

  async function handleShow(
    manifest: SnapshotManifest,
    event: Event | undefined,
  ) {
    if (!canWrite || forbidden || busy || !session.showSnapshot) return;
    actionControllerRef.current?.abort();
    const controller = new AbortController();
    actionControllerRef.current = controller;
    const interaction = startI26(snapshotInteraction.showSnapshot, event);
    setLoadingDetailId(manifest.id);
    setError(undefined);

    const res = await session.showSnapshot(
      manifest.id as Parameters<DesktopSession["showSnapshot"]>[0],
      { signal: controller.signal },
    );
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setLoadingDetailId(undefined);
    if (res.kind === "aborted") {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      if (res.kind === "forbidden") setForbidden(true);
      setError(snapshotErrorMessage(res));
      commitLayout(interaction, "failed");
      return;
    }

    setDetail(res.value);
    commitLayout(interaction, "completed");
  }

  async function handlePreviewRestore(
    manifest: SnapshotManifest,
    event: Event | undefined,
  ) {
    if (adminDisabled || !session.restoreSnapshot) return;
    actionControllerRef.current?.abort();
    const controller = new AbortController();
    actionControllerRef.current = controller;
    const interaction = startI26(snapshotInteraction.previewRestore, event);

    setRestoreTarget(manifest);
    setRestorePreview(undefined);
    setRestoreResult(undefined);
    setRestoreError(undefined);
    setRestoreBusy(true);

    const res = await session.restoreSnapshot(
      manifest.id as Parameters<DesktopSession["restoreSnapshot"]>[0],
      true,
      { signal: controller.signal },
    );
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setRestoreBusy(false);
    if (res.kind === "aborted") {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      if (res.kind === "forbidden") setForbidden(true);
      setRestoreError(snapshotErrorMessage(res));
      commitLayout(interaction, "failed");
      return;
    }

    setRestorePreview(res.value);
    commitLayout(interaction, "completed");
  }

  function resetRestoreDialog() {
    setRestoreTarget(undefined);
    setRestorePreview(undefined);
    setRestoreResult(undefined);
    setRestoreError(undefined);
  }

  function handleDoneRestore() {
    if (restoreBusy) return;
    resetRestoreDialog();
  }

  function handleCancelRestore(event: Event | undefined) {
    dismissRestoreDialog({
      busy: restoreBusy,
      hasTarget: restoreTarget !== undefined,
      hasResult: restoreResult !== undefined,
      event,
      startCancel: (ev) => startI26(snapshotInteraction.cancelRestore, ev),
      abortInFlight: () => actionControllerRef.current?.abort(),
      resetDialog: resetRestoreDialog,
    });
  }

  async function handleConfirmRestore(event: Event | undefined) {
    if (
      !restoreTarget ||
      !canWrite ||
      forbidden ||
      restoreBusy ||
      !session.restoreSnapshot
    ) {
      return;
    }
    actionControllerRef.current?.abort();
    const controller = new AbortController();
    actionControllerRef.current = controller;
    const interaction = startI26(snapshotInteraction.restoreSnapshot, event);
    setRestoreBusy(true);
    setRestoreError(undefined);

    const res = await session.restoreSnapshot(
      restoreTarget.id as Parameters<DesktopSession["restoreSnapshot"]>[0],
      false,
      { signal: controller.signal },
    );
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setRestoreBusy(false);
    if (res.kind === "aborted") {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      if (res.kind === "forbidden") setForbidden(true);
      setRestoreError(snapshotErrorMessage(res));
      commitLayout(interaction, "failed");
      return;
    }

    setRestoreResult(res.value);
    setNotice(
      res.value.safety_snapshot
        ? `Restored Snapshot; safety copy ${res.value.safety_snapshot.id} saved.`
        : "Restored Snapshot.",
    );
    commitLayout(interaction, "completed");
    void refreshList("list", undefined);
  }

  async function handlePrune(dryRun: boolean, event: Event | undefined) {
    if (!session.pruneSnapshots || !canWrite || forbidden || pruneBusy) return;
    actionControllerRef.current?.abort();
    const controller = new AbortController();
    actionControllerRef.current = controller;
    const interaction = startI26(snapshotInteraction.pruneSnapshots, event);

    if (dryRun) {
      setPruneOpen(true);
      setPrunePreview(undefined);
      setPruneResult(undefined);
    }
    setPruneBusy(true);
    setPruneError(undefined);

    const res = await session.pruneSnapshots(dryRun, {
      signal: controller.signal,
    });
    if (controller.signal.aborted || !mountedRef.current) {
      interaction?.end("superseded");
      return;
    }
    setPruneBusy(false);
    if (res.kind === "aborted") {
      interaction?.end("superseded");
      return;
    }
    if (res.kind !== "ok") {
      if (res.kind === "forbidden") setForbidden(true);
      setPruneError(snapshotErrorMessage(res));
      commitLayout(interaction, "failed");
      return;
    }

    if (dryRun) {
      setPrunePreview(res.value);
    } else {
      setPruneResult(res.value);
      setNotice(
        `Pruned ${res.value.removed.length} Snapshot(s); ${res.value.retained} retained.`,
      );
      void refreshList("list", undefined);
    }
    commitLayout(interaction, "completed");
  }

  return (
    <section
      ref={surfaceRef}
      className="snapshot-settings"
      aria-labelledby="snapshots-title"
    >
      <header className="snapshot-settings-head">
        <div>
          <h2 id="snapshots-title">Snapshots</h2>
          <p className="snapshot-settings-meta">
            {lastSnapshotAt
              ? `Latest Snapshot: ${formatSnapshotTimestamp(lastSnapshotAt)}`
              : "Whole-database point-in-time copies"}
          </p>
        </div>
        <div className="snapshot-settings-actions">
          <Button
            type="button"
            data-variant="outline"
            disabled={!canWrite || status === "loading" || busy}
            onClick={(event) => void refreshList("list", event.nativeEvent)}
          >
            Refresh
          </Button>
          <Button
            type="button"
            data-variant="outline"
            data-testid="snapshot-prune-open"
            disabled={adminDisabled}
            onClick={(event) => void handlePrune(true, event.nativeEvent)}
          >
            Prune…
          </Button>
        </div>
      </header>

      {!canWrite && (
        <div className="snapshot-settings-banner" role="status">
          <p>Offline (read only): reconnect to list or manage Snapshots.</p>
        </div>
      )}

      {forbidden && (
        <div
          className="snapshot-settings-banner"
          role="status"
          data-testid="snapshot-forbidden-banner"
        >
          <p>
            Snapshots require the Owner&rsquo;s passphrase session. Access
            Tokens cannot list, create, restore, or prune Snapshots.
          </p>
        </div>
      )}

      {notice && (
        <div className="snapshot-settings-banner" role="status">
          <p>{notice}</p>
        </div>
      )}

      {error && !forbidden && (
        <div className="snapshot-settings-alert" role="alert">
          <p>{error}</p>
          <Button
            type="button"
            data-variant="outline"
            disabled={!canWrite || status === "loading"}
            onClick={(event) => void refreshList("retry", event.nativeEvent)}
          >
            Retry
          </Button>
        </div>
      )}

      {reveal.error && (
        <div className="snapshot-settings-alert" role="alert">
          <p>{reveal.error}</p>
        </div>
      )}

      <SnapshotCreateForm
        reasonDraft={reasonDraft}
        reasonError={reasonError}
        adminDisabled={adminDisabled}
        creating={creating}
        onReasonChange={(next) => {
          setReasonDraft(next);
          if (reasonError) setReasonError(undefined);
        }}
        onSubmit={(event) => void handleCreate(event)}
      />

      {status === "loading" && (
        <p className="snapshot-settings-meta" role="status">
          Loading Snapshots…
        </p>
      )}

      {status === "ready" && snapshots.length === 0 && !forbidden && (
        <p className="snapshot-settings-meta">No Snapshots yet.</p>
      )}

      {snapshots.length > 0 && (
        <SnapshotListView
          snapshots={snapshots}
          adminDisabled={adminDisabled}
          loadingDetailId={loadingDetailId}
          reveal={reveal.props}
          onShow={(snap, event) => void handleShow(snap, event)}
          onPreviewRestore={(snap, event) =>
            void handlePreviewRestore(snap, event)
          }
        />
      )}

      {detail && (
        <SnapshotDetailCard
          manifest={detail}
          profiler={profiler}
          reveal={reveal.props}
          onClose={() => setDetail(undefined)}
        />
      )}

      <SnapshotRestoreDialog
        target={restoreTarget}
        preview={restorePreview}
        result={restoreResult}
        busy={restoreBusy}
        canWrite={canWrite && !forbidden}
        error={restoreError}
        onCancel={handleCancelRestore}
        onDone={handleDoneRestore}
        onConfirm={(event) => void handleConfirmRestore(event)}
      />

      <SnapshotPruneDialog
        open={pruneOpen}
        preview={prunePreview}
        result={pruneResult}
        busy={pruneBusy}
        canWrite={canWrite && !forbidden}
        error={pruneError}
        onClose={() => {
          if (pruneBusy) return;
          setPruneOpen(false);
          setPrunePreview(undefined);
          setPruneResult(undefined);
          setPruneError(undefined);
        }}
        onApply={(event) => void handlePrune(false, event)}
      />
    </section>
  );
}
