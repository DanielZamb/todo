import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useRef } from "react";
import { fileBrowser } from "../platform-words.ts";
import type {
  SnapshotManifest,
  SnapshotPruneReport,
  SnapshotRestoreReport,
} from "../session/session-snapshots.ts";
import { HiddenValue } from "./hidden-value.tsx";
import type { ShellProfiler } from "./interaction.ts";
import {
  formatByteSize,
  formatPruneSummary,
  formatRestoreImpact,
  formatSnapshotTimestamp,
  snapshotReasonKind,
  totalSnapshotTasks,
} from "./snapshot-state.ts";
import type { SnapshotRevealProps } from "./use-snapshot-reveal.ts";

export function SnapshotDetailCard({
  manifest,
  profiler,
  reveal,
  onClose,
}: {
  readonly manifest: SnapshotManifest;
  readonly profiler?: ShellProfiler;
  readonly reveal?: SnapshotRevealProps;
  readonly onClose: () => void;
}) {
  const revealing = reveal?.revealingId === manifest.id;
  return (
    <section
      className="snapshot-detail-card"
      aria-label="Snapshot details"
      data-testid="snapshot-detail-card"
    >
      <header className="snapshot-settings-head">
        <div>
          <h3>Snapshot details</h3>
          <p className="snapshot-settings-meta snapshot-mono">{manifest.id}</p>
        </div>
        <div className="snapshot-settings-actions">
          {reveal && (
            <Button
              type="button"
              data-testid="snapshot-detail-reveal"
              aria-label={`Reveal Snapshot ${manifest.id} in ${fileBrowser}`}
              disabled={!reveal.canReveal || revealing}
              onClick={(event) => reveal.onReveal(manifest, event.nativeEvent)}
            >
              {revealing ? "Revealing…" : "Reveal"}
            </Button>
          )}
          <Button type="button" onClick={onClose}>
            Close
          </Button>
        </div>
      </header>

      <dl className="snapshot-detail-grid">
        <div>
          <dt>Reason</dt>
          <dd>{manifest.reason}</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{formatSnapshotTimestamp(manifest.created_at)}</dd>
        </div>
        <div>
          <dt>Schema version</dt>
          <dd>{manifest.schema_version}</dd>
        </div>
        <div>
          <dt>Op log seq</dt>
          <dd>{manifest.seq}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{formatByteSize(manifest.size)}</dd>
        </div>
        <div>
          <dt>SHA-256</dt>
          <dd className="snapshot-mono">{manifest.sha256}</dd>
        </div>
        <div>
          <dt>Path</dt>
          <dd>
            <HiddenValue
              label="Snapshot path"
              value={manifest.path}
              profiler={profiler}
              showLabel={false}
            />
          </dd>
        </div>
        <div>
          <dt>Tasks by Profile</dt>
          <dd>
            {manifest.task_counts.length === 0 ? (
              "No Profiles"
            ) : (
              <ul>
                {manifest.task_counts.map((row) => (
                  <li key={row.profile}>
                    {row.name} ({row.profile}): {row.count}
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function formatRestorePreviewDescription(
  report: SnapshotRestoreReport,
): string {
  const beforeTasks = report.task_counts.reduce(
    (sum, row) => sum + row.before,
    0,
  );
  const afterTasks = report.task_counts.reduce(
    (sum, row) => sum + row.after,
    0,
  );
  const deltaSign = report.seq_delta >= 0 ? "+" : "";
  return `Preview: op log seq ${report.seq_before} -> ${report.seq_after} (${deltaSign}${report.seq_delta}), ${beforeTasks} -> ${afterTasks} Tasks.`;
}

export function SnapshotRestoreDialog({
  target,
  preview,
  result,
  busy,
  canWrite,
  error,
  onCancel,
  onDone,
  onConfirm,
}: {
  readonly target: SnapshotManifest | undefined;
  readonly preview: SnapshotRestoreReport | undefined;
  readonly result: SnapshotRestoreReport | undefined;
  readonly busy: boolean;
  readonly canWrite: boolean;
  readonly error?: string;
  readonly onCancel: (event: Event | undefined) => void;
  readonly onDone: () => void;
  readonly onConfirm: (event: Event | undefined) => void;
}) {
  const open = target !== undefined;
  const completed = result !== undefined;

  return (
    <AlertDialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next, details) => {
        if (!next) {
          if (completed) onDone();
          else onCancel(details.event);
        }
      }}
    >
      <AlertDialogBackdrop className="snapshot-dialog-backdrop" />
      <AlertDialogContent
        className="snapshot-dialog"
        data-testid="snapshot-restore-dialog"
      >
        <AlertDialogTitle>
          {completed ? "Snapshot restored" : "Restore database from Snapshot?"}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {completed
            ? formatRestoreImpact(result)
            : preview
              ? formatRestorePreviewDescription(preview)
              : target
                ? `Loading restore preview for "${target.reason}"…`
                : ""}
        </AlertDialogDescription>

        {!completed && (
          <div className="snapshot-settings-banner" role="status">
            <p>
              Before restoring, Todo takes a &ldquo;pre-restore&rdquo; Snapshot
              of the current database. Purged Task ids and credentials survive
              Restore.
            </p>
          </div>
        )}

        {(result ?? preview)?.task_counts.length ? (
          <table
            className="snapshot-impact-table"
            aria-label="Restore task count impact"
          >
            <thead>
              <tr>
                <th>Profile</th>
                <th>Before</th>
                <th>After</th>
              </tr>
            </thead>
            <tbody>
              {(result ?? preview)?.task_counts.map((row) => (
                <tr key={row.profile}>
                  <td>{row.name}</td>
                  <td>{row.before}</td>
                  <td>{row.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        {error && (
          <div className="snapshot-settings-alert" role="alert">
            <p>{error}</p>
          </div>
        )}

        <footer className="snapshot-dialog-footer">
          {completed ? (
            <Button
              type="button"
              data-variant="solid"
              data-testid="snapshot-restore-done"
              disabled={busy}
              onClick={() => onDone()}
            >
              Done
            </Button>
          ) : (
            <>
              <AlertDialogClose disabled={busy}>Cancel</AlertDialogClose>
              <Button
                type="button"
                data-variant="solid"
                data-testid="snapshot-restore-confirm"
                disabled={!canWrite || busy || !preview}
                onClick={(event) => onConfirm(event.nativeEvent)}
              >
                {busy ? "Restoring…" : "Restore database"}
              </Button>
            </>
          )}
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function SnapshotPruneDialog({
  open,
  preview,
  result,
  busy,
  canWrite,
  error,
  onClose,
  onApply,
}: {
  readonly open: boolean;
  readonly preview: SnapshotPruneReport | undefined;
  readonly result: SnapshotPruneReport | undefined;
  readonly busy: boolean;
  readonly canWrite: boolean;
  readonly error?: string;
  readonly onClose: () => void;
  readonly onApply: (event: Event | undefined) => void;
}) {
  const focusStart = useRef<HTMLDivElement>(null);
  const completed = result !== undefined;
  const active = result ?? preview;

  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogBackdrop className="snapshot-dialog-backdrop" />
      <DialogContent
        className="snapshot-dialog"
        data-testid="snapshot-prune-dialog"
        initialFocus={() => focusStart.current}
      >
        <div ref={focusStart} tabIndex={-1} className="snapshot-settings">
          <DialogTitle>
            {completed ? "Snapshots pruned" : "Prune Snapshots"}
          </DialogTitle>
          <DialogDescription>
            {active ? formatPruneSummary(active) : "Checking retention policy…"}
          </DialogDescription>

          {active && active.removed.length > 0 && (
            <ul className="snapshot-list" aria-label="Snapshots to prune">
              {active.removed.map((snap) => (
                <li key={snap.id} className="snapshot-row">
                  <div className="snapshot-row-main">
                    <span className="snapshot-row-title">{snap.reason}</span>
                    <span className="snapshot-settings-meta">
                      {formatSnapshotTimestamp(snap.created_at)} ·{" "}
                      {formatByteSize(snap.size)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {error && (
            <div className="snapshot-settings-alert" role="alert">
              <p>{error}</p>
            </div>
          )}

          <footer className="snapshot-dialog-footer">
            <Button type="button" disabled={busy} onClick={onClose}>
              {completed ? "Done" : "Cancel"}
            </Button>
            {!completed && (
              <Button
                type="button"
                data-variant="solid"
                data-testid="snapshot-prune-confirm"
                disabled={
                  !canWrite || busy || !preview || preview.removed.length === 0
                }
                onClick={(event) => onApply(event.nativeEvent)}
              >
                {busy ? "Pruning…" : "Prune"}
              </Button>
            )}
          </footer>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function SnapshotListView({
  snapshots,
  adminDisabled,
  loadingDetailId,
  reveal,
  onShow,
  onPreviewRestore,
}: {
  readonly snapshots: readonly SnapshotManifest[];
  readonly adminDisabled: boolean;
  readonly loadingDetailId?: string;
  readonly reveal?: SnapshotRevealProps;
  readonly onShow: (snap: SnapshotManifest, event: Event | undefined) => void;
  readonly onPreviewRestore: (
    snap: SnapshotManifest,
    event: Event | undefined,
  ) => void;
}) {
  return (
    <ul className="snapshot-list" aria-label="Stored Snapshots">
      {snapshots.map((snap) => {
        const kind = snapshotReasonKind(snap.reason);
        const count = totalSnapshotTasks(snap.task_counts);
        const revealing = reveal?.revealingId === snap.id;
        return (
          <li key={snap.id} className="snapshot-row" data-snapshot-id={snap.id}>
            <div className="snapshot-row-main">
              <div className="snapshot-row-title">
                <span>{snap.reason}</span>
                <span className="snapshot-badge" data-kind={kind}>
                  {kind}
                </span>
              </div>
              <div className="snapshot-settings-meta">
                {formatSnapshotTimestamp(snap.created_at)} · {count}{" "}
                {count === 1 ? "Task" : "Tasks"} · {formatByteSize(snap.size)}
              </div>
            </div>
            <div className="snapshot-settings-actions">
              {reveal && (
                <Button
                  type="button"
                  data-variant="outline"
                  data-testid={`snapshot-reveal-${snap.id}`}
                  aria-label={`Reveal ${snap.reason} in ${fileBrowser}`}
                  disabled={!reveal.canReveal || revealing}
                  onClick={(event) => reveal.onReveal(snap, event.nativeEvent)}
                >
                  {revealing ? "Revealing…" : "Reveal"}
                </Button>
              )}
              <Button
                type="button"
                data-variant="outline"
                disabled={adminDisabled}
                onClick={(event) => onShow(snap, event.nativeEvent)}
              >
                {loadingDetailId === snap.id ? "Loading…" : "Details"}
              </Button>
              <Button
                type="button"
                data-variant="outline"
                data-testid={`snapshot-restore-${snap.id}`}
                disabled={adminDisabled}
                onClick={(event) => onPreviewRestore(snap, event.nativeEvent)}
              >
                Restore…
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function SnapshotCreateForm({
  reasonDraft,
  reasonError,
  adminDisabled,
  creating,
  onReasonChange,
  onSubmit,
}: {
  readonly reasonDraft: string;
  readonly reasonError?: string;
  readonly adminDisabled: boolean;
  readonly creating: boolean;
  readonly onReasonChange: (next: string) => void;
  readonly onSubmit: (event: Event | undefined) => void;
}) {
  return (
    <form
      className="snapshot-create-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(event.nativeEvent);
      }}
    >
      <div className="snapshot-create-field">
        <Field name="snapshot-reason">
          <FieldLabel>Reason (optional)</FieldLabel>
          <Input
            aria-label="Snapshot reason"
            value={reasonDraft}
            readOnly={adminDisabled}
            placeholder="manual"
            onValueChange={onReasonChange}
          />
        </Field>
      </div>
      <Button
        type="submit"
        data-variant="solid"
        data-testid="snapshot-create-submit"
        disabled={adminDisabled}
      >
        {creating ? "Creating…" : "Create Snapshot"}
      </Button>
      {reasonError && (
        <p className="snapshot-settings-alert" role="alert">
          {reasonError}
        </p>
      )}
    </form>
  );
}
