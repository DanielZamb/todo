import type { IntentOutcome, ProfileSnapshot } from "@todo/client-core";
import type { AttachManyReport } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { attachManyTasks } from "./attachment-commands.ts";
import { attachmentInteraction } from "./attachment-interactions.ts";
import {
  type AttachManyDrawn,
  type AttachmentDraftItem,
  type AttachmentKind,
  type AttachmentWriteBlock,
  attachManyRowsByTaskId,
  buildAttachManyRequest,
  captureAttachManyDrawn,
  formatAttachManyRowStatus,
  formatAttachManySummary,
  formatAttachmentWriteError,
  hasAttachManyDrifted,
  retainAttachManyTaskIds,
  validateAttachmentDraft,
} from "./attachment-state.ts";
import { validateElectronAttachmentTarget } from "./attachment-validation.ts";
import type { Task } from "./commands.ts";
import { useTaskWrite } from "./task-write.ts";
import "./attachments.css";

type TaskWrite = ReturnType<typeof useTaskWrite>;
type QueuedDraft = {
  readonly id: number;
  readonly item: AttachmentDraftItem;
};

const batchKinds = [
  { value: "link", label: "Link URL" },
  { value: "file", label: "File path" },
  { value: "image", label: "Image path" },
] as const;

function isAttachManyReport(outcome: IntentOutcome): outcome is Extract<
  IntentOutcome,
  { kind: "settled" | "unchanged" }
> & {
  readonly attachMany: AttachManyReport;
} {
  return (
    (outcome.kind === "settled" || outcome.kind === "unchanged") &&
    outcome.attachMany !== undefined
  );
}

export function batchReadOnlyNotice(
  canWrite: boolean,
  writeBlock?: AttachmentWriteBlock,
  readOnlyReason?: string,
): string | undefined {
  if (canWrite) return undefined;
  switch (writeBlock) {
    case "draft":
      return "Save or discard your Task draft before previewing or batch attaching.";
    case "conflict":
      return "Resolve the Task conflict before previewing or batch attaching.";
    case "unknown":
      return "Check History or reload before previewing or batch attaching.";
    case "offline":
      return "Offline (read only): reconnect to preview or batch attach.";
    default:
      return (
        readOnlyReason ??
        "Offline (read only): reconnect to preview or batch attach."
      );
  }
}

function partitionSeedItems(items: readonly AttachmentDraftItem[]): {
  readonly valid: readonly AttachmentDraftItem[];
  readonly rejectedError: string | undefined;
} {
  const valid: AttachmentDraftItem[] = [];
  let rejectedError: string | undefined;
  for (const item of items) {
    const check = validateElectronAttachmentTarget(item);
    if (check.ok) valid.push(item);
    else rejectedError ??= check.error;
  }
  return { valid, rejectedError };
}

export type AttachManyInitialState = {
  readonly selected?: readonly Task["id"][];
  readonly queued?: readonly AttachmentDraftItem[];
  readonly report?: AttachManyReport;
  readonly applied?: boolean;
};

export function AttachManyDialogBody({
  snapshot,
  priorityTaskIds,
  seedItem,
  seedItems,
  initialSelectedIds,
  canWrite,
  writeBlock,
  readOnlyReason,
  seedWarning,
  pending,
  write,
  onClose,
  initial,
}: {
  snapshot: ProfileSnapshot;
  priorityTaskIds?: readonly Task["id"][];
  seedItem?: AttachmentDraftItem;
  seedItems?: readonly AttachmentDraftItem[];
  initialSelectedIds?: readonly Task["id"][];
  canWrite: boolean;
  writeBlock?: AttachmentWriteBlock;
  readOnlyReason?: string;
  seedWarning?: string;
  pending: boolean;
  write: TaskWrite;
  onClose: () => void;
  initial?: AttachManyInitialState;
}) {
  const initialItems = [
    ...(seedItem ? [seedItem] : []),
    ...(seedItems ?? []),
    ...(initial?.queued ?? []),
  ];
  const seedPartition = partitionSeedItems(initialItems);
  const [drawn, setDrawn] = useState<AttachManyDrawn>(() =>
    captureAttachManyDrawn(snapshot, priorityTaskIds),
  );
  const [selectedIds, setSelectedIds] = useState<Set<Task["id"]>>(
    () => new Set(initialSelectedIds ?? initial?.selected ?? []),
  );
  const [kind, setKind] = useState<AttachmentKind>(
    () => seedItem?.kind ?? "link",
  );
  const [targetText, setTargetText] = useState("");
  const [labelText, setLabelText] = useState("");
  const nextQueuedId = useRef(seedPartition.valid.length + 1);
  const [queued, setQueued] = useState<readonly QueuedDraft[]>(() =>
    seedPartition.valid.map((item, id) => ({ id: id + 1, item })),
  );
  const [seedError, setSeedError] = useState<string | undefined>(
    () => seedWarning ?? seedPartition.rejectedError,
  );
  const [report, setReport] = useState<AttachManyReport | undefined>(
    () => initial?.report,
  );
  const [applied, setApplied] = useState(() => initial?.applied === true);

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const drifted = hasAttachManyDrifted(drawn, snapshot);
  const draftCheck = validateAttachmentDraft(kind, targetText, "", labelText);
  const queuedItems = queued.map((entry) => entry.item);
  const requestCheck = buildAttachManyRequest(
    drawn,
    selectedIds,
    queuedItems,
    true,
  );
  const rowsByTask = attachManyRowsByTaskId(report);

  function addDraftItem() {
    if (busy || applied || !draftCheck.ok) return;
    const id = nextQueuedId.current++;
    setQueued((prev) => [...prev, { id, item: draftCheck.item }]);
    setTargetText("");
    setLabelText("");
    setSeedError(undefined);
    setReport(undefined);
    if (!unknown && write.state.kind !== "idle") write.reset();
  }

  function reloadDrawn() {
    if (busy) return;
    const nextDrawn = captureAttachManyDrawn(snapshot, priorityTaskIds);
    setDrawn(nextDrawn);
    setSelectedIds((prev) => retainAttachManyTaskIds(prev, nextDrawn));
    setSeedError(undefined);
    setReport(undefined);
    setApplied(false);
    write.reset();
  }

  function submit(dryRun: boolean, event: Event | undefined) {
    if (!canWrite || busy || unknown || applied) return;
    const built = buildAttachManyRequest(
      drawn,
      selectedIds,
      queuedItems,
      dryRun,
    );
    if (!built.ok) return;
    const category = dryRun
      ? attachmentInteraction.previewAttachments
      : attachmentInteraction.applyAttachments;
    write.submit(
      attachManyTasks(built.payload),
      undefined,
      category,
      event,
      undefined,
      (outcome: IntentOutcome) => {
        if (isAttachManyReport(outcome)) {
          setReport(outcome.attachMany);
          if (!dryRun) setApplied(true);
        }
      },
    );
  }

  const writeError = formatAttachmentWriteError(write.state);
  const readOnlyBanner = batchReadOnlyNotice(
    canWrite,
    writeBlock,
    readOnlyReason,
  );

  return (
    <>
      <header className="attach-many-header">
        <div>
          <DialogTitle>Batch attach</DialogTitle>
          <DialogDescription className="attach-many-subtitle">
            {selectedIds.size} Tasks · {queued.length} Attachments queued
          </DialogDescription>
        </div>
        <Button
          type="button"
          className="shell-control"
          aria-label="Close Batch attach"
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" />
        </Button>
      </header>

      <div className="attach-many-scroll">
        {readOnlyBanner && (
          <div className="attachments-banner" role="status">
            <p>{readOnlyBanner}</p>
          </div>
        )}

        {seedError && (
          <p
            className="attachments-error attachments-inline-error"
            role="alert"
            data-testid="attach-many-seed-error"
          >
            {seedError}
          </p>
        )}

        {drifted && (
          <div className="attachments-banner" role="status">
            <p>
              New changes arrived in this Profile. Reload to refresh Versions.
            </p>
            <Button type="button" disabled={busy} onClick={reloadDrawn}>
              Reload
            </Button>
          </div>
        )}

        <fieldset className="attachments-batch-compose">
          <legend className="sr-only">Attachment items</legend>
          <SegmentedControl<AttachmentKind>
            className="attachments-kind-switch"
            aria-label="Batch attachment kind"
            value={kind}
            disabled={busy || applied}
            onValueChange={(next) => {
              if (next === "link" || next === "file" || next === "image")
                setKind(next);
            }}
          >
            <SegmentedControlIndicator />
            {batchKinds.map((choice) => (
              <SegmentedControlItem key={choice.value} value={choice.value}>
                {choice.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>

          <Field name="attach-many-target">
            <FieldLabel>{kind === "link" ? "URL" : "Absolute path"}</FieldLabel>
            <Input
              aria-label="Batch attachment target"
              aria-invalid={
                !draftCheck.ok && targetText.trim().length > 0
                  ? true
                  : undefined
              }
              value={targetText}
              readOnly={busy || applied}
              placeholder={
                kind === "link" ? "https://example.com/spec" : "/path/to/file"
              }
              onValueChange={setTargetText}
            />
          </Field>

          <Field name="attach-many-label">
            <FieldLabel>Label (optional)</FieldLabel>
            <Input
              aria-label="Batch attachment label"
              value={labelText}
              readOnly={busy || applied}
              placeholder="Optional label"
              onValueChange={setLabelText}
            />
          </Field>

          <div className="attachments-kind-row">
            <Button
              type="button"
              disabled={busy || applied || !draftCheck.ok}
              onClick={addDraftItem}
            >
              Add to batch
            </Button>
            {!draftCheck.ok && targetText.trim().length > 0 && (
              <span
                className="attachments-error attachments-inline-error"
                role="alert"
                data-testid="attach-many-validation-error"
              >
                {draftCheck.error}
              </span>
            )}
          </div>

          {queued.length > 0 && (
            <ul className="attach-many-list" aria-label="Queued attachments">
              {queued.map((entry) => (
                <li key={entry.id} className="attach-many-row">
                  <span className="attach-many-target-label">
                    {entry.item.label ? `${entry.item.label} · ` : ""}
                    {entry.item.kind === "link"
                      ? entry.item.url
                      : entry.item.path}
                  </span>
                  <Button
                    type="button"
                    disabled={busy || applied}
                    onClick={() =>
                      setQueued((prev) =>
                        prev.filter((candidate) => candidate.id !== entry.id),
                      )
                    }
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <div className="attach-many-targets">
          <ul className="attach-many-list" aria-label="Target Tasks">
            {drawn.tasks.map((candidate) => {
              const checked = selectedIds.has(candidate.id);
              const row = rowsByTask.get(candidate.id);
              return (
                <li key={candidate.id}>
                  <Label className="attach-many-row" data-state={row?.outcome}>
                    <Checkbox
                      checked={checked}
                      disabled={busy || applied}
                      onCheckedChange={(next) => {
                        setSelectedIds((prev) => {
                          const updated = new Set(prev);
                          if (next === true) updated.add(candidate.id);
                          else updated.delete(candidate.id);
                          return updated;
                        });
                        setReport(undefined);
                        if (!unknown && write.state.kind !== "idle")
                          write.reset();
                      }}
                    >
                      <CheckboxIndicator>
                        <Icon name="check" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="attach-many-task-title">
                      {candidate.title}
                    </span>
                    {row && (
                      <span
                        className={
                          row.outcome === "rejected"
                            ? "attachments-error"
                            : "attachments-status"
                        }
                      >
                        {formatAttachManyRowStatus(
                          row,
                          report?.dry_run === true,
                        )}
                      </span>
                    )}
                  </Label>
                </li>
              );
            })}
          </ul>
        </div>

        {report && (
          <div className="attachments-banner" role="status">
            <p>{formatAttachManySummary(report)}</p>
          </div>
        )}

        {writeError && (
          <p className="attachments-error" role="alert">
            {writeError}
          </p>
        )}
      </div>

      <footer className="attach-many-footer">
        <span className="attachments-status">
          {busy
            ? "Pending…"
            : !requestCheck.ok
              ? requestCheck.error
              : report
                ? formatAttachManySummary(report)
                : ""}
        </span>
        <Button type="button" disabled={busy} onClick={reloadDrawn}>
          Reload
        </Button>
        <Button type="button" disabled={busy} onClick={onClose}>
          {applied ? "Done" : "Cancel"}
        </Button>
        <Button
          type="button"
          data-testid="attach-many-preview"
          disabled={!canWrite || busy || unknown || applied || !requestCheck.ok}
          onClick={(event) => submit(true, event.nativeEvent)}
        >
          Preview
        </Button>
        <Button
          type="button"
          data-variant="solid"
          data-testid="attach-many-apply"
          disabled={!canWrite || busy || unknown || applied || !requestCheck.ok}
          onClick={(event) => submit(false, event.nativeEvent)}
        >
          Apply
        </Button>
      </footer>
    </>
  );
}

export function AttachManyDialog({
  open,
  snapshot,
  priorityTaskIds,
  seedItem,
  seedItems,
  initialSelectedIds,
  session,
  profiler,
  canWrite,
  writeBlock,
  readOnlyReason,
  seedWarning,
  pending,
  onClose,
}: {
  open: boolean;
  snapshot: ProfileSnapshot;
  priorityTaskIds?: readonly Task["id"][];
  seedItem?: AttachmentDraftItem;
  seedItems?: readonly AttachmentDraftItem[];
  initialSelectedIds?: readonly Task["id"][];
  session: DesktopSession;
  profiler?: ShellProfiler;
  canWrite: boolean;
  writeBlock?: AttachmentWriteBlock;
  readOnlyReason?: string;
  seedWarning?: string;
  pending: boolean;
  onClose: () => void;
}) {
  const focusStart = useRef<HTMLDivElement>(null);
  const write = useTaskWrite<HTMLDivElement>(
    session,
    snapshot.profile_id,
    profiler,
  );
  const busy = pending || write.state.kind === "pending";

  function handleClose() {
    if (busy) return;
    write.reset();
    onClose();
  }

  return (
    <div ref={write.surface}>
      <Dialog
        open={open}
        dismissible={!busy}
        onOpenChange={(next) => {
          if (!next) handleClose();
        }}
      >
        <DialogBackdrop className="attach-many-backdrop" />
        <DialogContent
          className="attach-many-dialog"
          data-testid="attach-many-dialog"
          initialFocus={() => focusStart.current}
        >
          <div ref={focusStart} tabIndex={-1} className="attach-many-shell">
            {open && (
              <AttachManyDialogBody
                snapshot={snapshot}
                priorityTaskIds={priorityTaskIds}
                seedItem={seedItem}
                seedItems={seedItems}
                initialSelectedIds={initialSelectedIds}
                canWrite={canWrite}
                writeBlock={writeBlock}
                readOnlyReason={readOnlyReason}
                seedWarning={seedWarning}
                pending={pending}
                write={write}
                onClose={handleClose}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
