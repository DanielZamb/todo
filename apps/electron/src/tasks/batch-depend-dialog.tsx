import type { IntentOutcome, ProfileSnapshot } from "@todo/client-core";
import type { BatchEdgeReport } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  DialogClose,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { useState } from "react";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { batchDependTasks } from "./batch-depend-commands.ts";
import { batchDependInteraction } from "./batch-depend-interactions.ts";
import {
  type BatchDependDrawn,
  type BatchEdgeAction,
  type BatchEdgeDraftItem,
  buildBatchEdgeRequest,
  captureBatchDependDrawn,
  formatBatchEdgeSummary,
  hasBatchDependDrifted,
  moveQueueItem,
  presentBatchEdgeResult,
  projectQueueVersions,
  retainValidQueueItems,
  taskLabel,
  validateEdgeDraft,
} from "./batch-depend-state.ts";
import type { Task } from "./commands.ts";
import { taskInteraction, type useTaskWrite } from "./task-write.ts";
import "./batch-depend.css";

type TaskWrite = ReturnType<typeof useTaskWrite<HTMLDivElement>>;

export type BatchDependInitialState = {
  readonly items?: readonly BatchEdgeDraftItem[];
  readonly report?: BatchEdgeReport;
  readonly applied?: boolean;
};

export function BatchDependPanel({
  snapshot,
  root,
  canWrite,
  busy: parentBusy,
  profiler,
  write,
  onBack,
  initial,
}: {
  snapshot: ProfileSnapshot;
  root: Task;
  canWrite: boolean;
  busy: boolean;
  profiler?: ShellProfiler;
  write: TaskWrite;
  onBack: (event: Event | undefined) => void;
  initial?: BatchDependInitialState;
}) {
  const [drawn, setDrawn] = useState<BatchDependDrawn>(() =>
    captureBatchDependDrawn(snapshot, root.id),
  );
  const [action, setAction] = useState<BatchEdgeAction>("depend");
  const [dependentId, setDependentId] = useState<Task["id"]>(root.id);
  const [blockerId, setBlockerId] = useState<Task["id"] | "">(
    () => drawn.tasks.find((task) => task.id !== root.id)?.id ?? "",
  );
  const [items, setItems] = useState<readonly BatchEdgeDraftItem[]>(
    () => initial?.items ?? [],
  );
  const [nextItemId, setNextItemId] = useState(
    () => (initial?.items?.length ?? 0) + 1,
  );
  const [report, setReport] = useState<BatchEdgeReport | undefined>(
    () => initial?.report,
  );
  const [applied, setApplied] = useState(() => initial?.applied === true);

  const busy = parentBusy || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const drifted = hasBatchDependDrifted(drawn, snapshot);
  const draftCheck = validateEdgeDraft(
    action,
    dependentId,
    blockerId,
    drawn,
    items.length,
  );
  const projectedVersions = projectQueueVersions(drawn, items);
  const canSubmit =
    canWrite && !busy && !unknown && !applied && items.length > 0;

  function recordAction(
    category: (typeof batchDependInteraction)[keyof typeof batchDependInteraction],
    event: Event | undefined,
  ) {
    const interaction = taskInteraction(profiler, category, event);
    if (interaction)
      write.receipt.current = { interaction, outcome: "completed" };
  }

  function clearStaleOutcome() {
    setReport(undefined);
    if (!unknown && write.state.kind !== "idle") write.reset();
  }

  function addItem(event: Event | undefined) {
    if (busy || applied || !draftCheck.ok || !blockerId) return;
    recordAction(batchDependInteraction.confirm, event);
    const id = nextItemId;
    setNextItemId(id + 1);
    setItems((prev) => [...prev, { id, action, dependentId, blockerId }]);
    clearStaleOutcome();
  }

  function swapPair(event: Event | undefined) {
    if (busy || applied || !blockerId) return;
    recordAction(batchDependInteraction.confirm, event);
    const prevDependent = dependentId;
    setDependentId(blockerId);
    setBlockerId(prevDependent);
  }

  function reorder(index: number, delta: -1 | 1, event: Event | undefined) {
    if (busy || applied) return;
    recordAction(batchDependInteraction.confirm, event);
    setItems((prev) => moveQueueItem(prev, index, delta));
    clearStaleOutcome();
  }

  function removeItem(id: number, event: Event | undefined) {
    if (busy || applied) return;
    recordAction(batchDependInteraction.confirm, event);
    setItems((prev) => prev.filter((item) => item.id !== id));
    clearStaleOutcome();
  }

  function reloadDrawn(event: Event | undefined) {
    if (busy) return;
    recordAction(batchDependInteraction.review, event);
    const nextDrawn = captureBatchDependDrawn(snapshot, root.id);
    setDrawn(nextDrawn);
    setItems((prev) => retainValidQueueItems(prev, nextDrawn));
    if (!nextDrawn.byId.has(dependentId)) setDependentId(root.id);
    if (blockerId && !nextDrawn.byId.has(blockerId)) {
      setBlockerId(
        nextDrawn.tasks.find((task) => task.id !== root.id)?.id ?? "",
      );
    }
    setReport(undefined);
    setApplied(false);
    write.reset();
  }

  function submitBatch(dryRun: boolean, event: Event | undefined) {
    if (!canWrite || busy || unknown || applied) return;
    const built = buildBatchEdgeRequest(drawn, items, dryRun);
    if (!built.ok) return;
    const category = dryRun
      ? batchDependInteraction.preview
      : batchDependInteraction.apply;
    write.submit(
      batchDependTasks(built.request),
      undefined,
      category,
      event,
      undefined,
      (outcome: IntentOutcome) => {
        if (
          (outcome.kind === "settled" || outcome.kind === "unchanged") &&
          outcome.batchEdges
        ) {
          setReport(outcome.batchEdges);
          if (!dryRun) setApplied(true);
        }
      },
    );
  }

  const writeError =
    write.state.kind === "refused"
      ? write.state.reason
      : write.state.kind === "failed"
        ? write.state.error.message
        : write.state.kind === "unknown"
          ? write.state.reason
          : write.state.kind === "stale_scope"
            ? "The authorized scope changed. Open History or Reload before trying again."
            : undefined;

  const dependentTitle = drawn.byId.get(dependentId)?.title ?? dependentId;
  const blockerTitle =
    blockerId === ""
      ? "Choose blocker Task"
      : (drawn.byId.get(blockerId)?.title ?? blockerId);

  return (
    <>
      <header className="batch-depend-header">
        <div>
          <DialogTitle>Batch dependencies</DialogTitle>
          <DialogDescription className="batch-depend-subtitle">
            {drawn.tasks.length} drawn Tasks · {items.length} queued
          </DialogDescription>
        </div>
        <DialogClose
          className="shell-control"
          aria-label="Close Batch dependencies"
          disabled={busy}
        >
          <Icon name="close" />
        </DialogClose>
      </header>

      <div className="dependency-scroll">
        {!canWrite && (
          <div className="batch-depend-banner" role="status">
            <p>
              Dependencies are read-only while offline or writes are
              unavailable.
            </p>
          </div>
        )}

        {drifted && (
          <div className="batch-depend-banner" role="status">
            <p>
              New changes arrived in this Profile. Reload to review latest
              Versions.
            </p>
            <Button
              type="button"
              disabled={busy}
              onClick={(event) => reloadDrawn(event.nativeEvent)}
            >
              Reload
            </Button>
          </div>
        )}

        <section className="batch-depend-builder" aria-label="Add batch item">
          <div className="batch-depend-action-row">
            <RadioGroup<BatchEdgeAction>
              className="batch-depend-action-row"
              aria-label="Dependency action"
              value={action}
              disabled={busy || applied}
              onValueChange={(next, details) => {
                if (next === "depend" || next === "undepend") {
                  recordAction(batchDependInteraction.confirm, details.event);
                  setAction(next);
                }
              }}
            >
              <Radio value="depend" className="batch-depend-chip">
                <RadioIndicator />
                Add Dependency
              </Radio>
              <Radio value="undepend" className="batch-depend-chip">
                <RadioIndicator />
                Remove Dependency
              </Radio>
            </RadioGroup>
            <Button
              type="button"
              disabled={busy || applied || !blockerId}
              onClick={(event) => swapPair(event.nativeEvent)}
            >
              Swap
            </Button>
          </div>

          <div className="batch-depend-selectors">
            <Field name="batch-dependent">
              <FieldLabel>Dependent (waits)</FieldLabel>
              <Select
                value={dependentId}
                disabled={busy || applied}
                onValueChange={(next) => {
                  if (
                    typeof next === "string" &&
                    drawn.byId.has(next as Task["id"])
                  )
                    setDependentId(next as Task["id"]);
                }}
              >
                <SelectTrigger
                  aria-label="Dependent Task"
                  className="batch-depend-select-trigger"
                >
                  <SelectValue placeholder="Choose dependent Task">
                    {dependentTitle}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent className="batch-depend-select-content">
                  {drawn.tasks.map((candidate) => (
                    <SelectItem
                      key={candidate.id}
                      value={candidate.id}
                      className="batch-depend-select-item"
                    >
                      <SelectItemText>
                        {taskLabel(candidate, drawn.projectNames, candidate.id)}
                      </SelectItemText>
                      <SelectItemIndicator>
                        <Icon name="check" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field name="batch-blocker">
              <FieldLabel>Blocker (must finish first)</FieldLabel>
              <Select
                value={blockerId}
                disabled={busy || applied || drawn.tasks.length === 0}
                onValueChange={(next) => {
                  if (
                    typeof next === "string" &&
                    drawn.byId.has(next as Task["id"])
                  )
                    setBlockerId(next as Task["id"]);
                }}
              >
                <SelectTrigger
                  aria-label="Blocker Task"
                  className="batch-depend-select-trigger"
                >
                  <SelectValue placeholder="Choose blocker Task">
                    {blockerTitle}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent className="batch-depend-select-content">
                  {drawn.tasks.map((candidate) => (
                    <SelectItem
                      key={candidate.id}
                      value={candidate.id}
                      className="batch-depend-select-item"
                    >
                      <SelectItemText>
                        {taskLabel(candidate, drawn.projectNames, candidate.id)}
                      </SelectItemText>
                      <SelectItemIndicator>
                        <Icon name="check" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <div className="batch-depend-action-row">
            <Button
              type="button"
              disabled={busy || applied || !draftCheck.ok}
              onClick={(event) => addItem(event.nativeEvent)}
            >
              Add to batch
            </Button>
            {action === "depend" && blockerId === dependentId && (
              <span className="batch-depend-subtitle">
                Self-dependency will be refused by the server.
              </span>
            )}
            {!draftCheck.ok && (
              <span className="batch-depend-subtitle">{draftCheck.error}</span>
            )}
          </div>
        </section>

        {items.length === 0 ? (
          <p className="dependency-empty">
            No Dependency changes queued yet. Add items above to preview or
            apply.
          </p>
        ) : (
          <ol className="batch-depend-queue" aria-label="Queued edges">
            {items.map((item, index) => {
              const dep = drawn.byId.get(item.dependentId);
              const blk = drawn.byId.get(item.blockerId);
              const projectedVersion = projectedVersions[index];
              const entry = report?.results[index];
              const view = entry
                ? presentBatchEdgeResult(
                    entry,
                    report?.dry_run === true,
                    drawn.tasks,
                  )
                : undefined;
              return (
                <li
                  key={item.id}
                  className="batch-depend-item"
                  data-role={view?.kind === "refused" ? view.role : undefined}
                >
                  <div className="batch-depend-item-top">
                    <span className="batch-depend-item-edge">
                      <span className="batch-depend-item-title">
                        {item.action === "depend" ? "Add" : "Remove"}:{" "}
                        {dep?.title ?? item.dependentId}{" "}
                        {item.action === "depend"
                          ? "depends on"
                          : "unlinked from"}{" "}
                        {blk?.title ?? item.blockerId}
                      </span>
                      <span className="batch-depend-item-meta">
                        #{index + 1} · {item.action}
                        {projectedVersion === undefined
                          ? ""
                          : ` · v${projectedVersion}`}
                        {view ? ` · ${view.label}` : ""}
                        {view?.kind === "applied"
                          ? ` (${view.versionText})`
                          : ""}
                      </span>
                    </span>
                    <div className="batch-depend-item-controls">
                      <Button
                        type="button"
                        aria-label={`Move item ${index + 1} up`}
                        disabled={busy || applied || index === 0}
                        onClick={(event) =>
                          reorder(index, -1, event.nativeEvent)
                        }
                      >
                        Up
                      </Button>
                      <Button
                        type="button"
                        aria-label={`Move item ${index + 1} down`}
                        disabled={busy || applied || index === items.length - 1}
                        onClick={(event) =>
                          reorder(index, 1, event.nativeEvent)
                        }
                      >
                        Down
                      </Button>
                      <Button
                        type="button"
                        aria-label={`Remove item ${index + 1}`}
                        disabled={busy || applied}
                        onClick={(event) =>
                          removeItem(item.id, event.nativeEvent)
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  </div>

                  {view?.kind === "applied" && view.warnings.length > 0 && (
                    <div className="batch-depend-row-feedback" role="status">
                      {view.warnings.map((warning) => (
                        <div
                          key={warning.message}
                          className="batch-depend-warning"
                        >
                          <p>{warning.message}</p>
                          {warning.path.length > 0 && (
                            <ol className="dependency-witness">
                              {warning.path.map(({ id, title }) => (
                                <li key={id}>{title}</li>
                              ))}
                            </ol>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {view?.kind === "refused" && (
                    <div className="batch-depend-row-feedback" role="status">
                      <p>{view.message}</p>
                      {view.advice && <p>{view.advice}</p>}
                      {view.witnesses.length > 0 && (
                        <ol
                          className="dependency-witness"
                          data-loop={view.loop}
                        >
                          {view.witnesses.map(({ id, title, status }, idx) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: dependency loops name the same Task at start and end
                            <li key={`${id}:${idx}`} title={title}>
                              {view.loop && idx > 0 && (
                                <span aria-hidden="true">→ </span>
                              )}
                              {title}
                              {status &&
                                ` · ${status === "cancelled" ? "Cancelled" : status}`}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {report && (
          <div className="batch-depend-summary" role="status">
            {formatBatchEdgeSummary(report)}
          </div>
        )}

        {writeError && (
          <p className="batch-depend-error" role="alert">
            {writeError}
          </p>
        )}
      </div>

      <footer>
        <p className="dependency-save-hint">
          {busy
            ? "Pending…"
            : report
              ? formatBatchEdgeSummary(report)
              : "Preview checks cycles, blockers, and Versions."}
        </p>
        <span className="batch-depend-footer-actions">
          <Button
            type="button"
            disabled={busy}
            onClick={(event) => reloadDrawn(event.nativeEvent)}
          >
            Reload
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={(event) => onBack(event.nativeEvent)}
          >
            {applied ? "Done" : "Back"}
          </Button>
          <Button
            type="button"
            data-testid="dependency-batch-preview"
            disabled={!canSubmit}
            onClick={(event) => submitBatch(true, event.nativeEvent)}
          >
            Preview
          </Button>
          <Button
            type="button"
            data-variant="solid"
            data-testid="dependency-batch-apply"
            disabled={!canSubmit}
            onClick={(event) => submitBatch(false, event.nativeEvent)}
          >
            Apply
          </Button>
        </span>
      </footer>
    </>
  );
}
