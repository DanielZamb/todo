import { recordingLimits } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ProfilerSessionApi } from "../session/session-profiler.ts";
import {
  formatBatchCount,
  formatBytes,
  formatEventCount,
} from "./diagnostics-format.ts";
import { commitLayoutReceipts } from "./diagnostics-interactions.ts";
import {
  DiagnosticsCard,
  SectionHeading,
  StatGrid,
} from "./diagnostics-pane-primitives.tsx";
import {
  ComparePanel,
  ExportPanel,
  RunSummaryPanel,
} from "./diagnostics-recordings-panels.tsx";
import {
  createRecordingsController,
  type RecordingsViewState,
} from "./diagnostics-recordings-state.ts";
import type { ShellProfiler } from "./interaction.ts";
import "./diagnostics-recordings.css";

export function RecordingsPane({
  profilerApi,
  profiler,
  copyText,
  active,
  blockedReason,
  initialState,
}: {
  readonly profilerApi: ProfilerSessionApi;
  readonly profiler?: ShellProfiler | undefined;
  readonly copyText?: ((value: string) => Promise<void>) | undefined;
  readonly active: boolean;
  readonly blockedReason?: string | undefined;
  readonly initialState?: Partial<RecordingsViewState>;
}) {
  const [controller] = useState(() =>
    createRecordingsController({
      profilerApi,
      profiler,
      copyText,
      ...(initialState ? { initialState } : {}),
    }),
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const draftId = useId();
  const runsListId = useId();

  useLayoutEffect(() => {
    const receipts = controller.takeReceipts(state);
    if (receipts.length === 0) return;
    commitLayoutReceipts(rootRef.current, receipts);
  }, [controller, state]);

  useEffect(() => {
    controller.setBlocked(blockedReason);
  }, [controller, blockedReason]);

  useEffect(() => {
    if (active && state.runs.status === "idle" && !blockedReason) {
      void controller.loadRuns();
    }
  }, [active, blockedReason, controller, state.runs.status]);

  useEffect(() => () => controller.dispose(), [controller]);

  const blocked = blockedReason !== undefined;
  const loadedRuns = state.runs.status === "idle" ? [] : state.runs.runs;
  const draftBytes = new TextEncoder().encode(state.ingestDraft).byteLength;
  const runsBusy =
    state.runs.status === "loading" ||
    (state.runs.status === "ready" && Boolean(state.runs.loadingMore));

  return (
    <div
      ref={rootRef}
      className="diagnostics-recordings"
      data-testid="recordings-pane"
    >
      {blockedReason && (
        <div
          className="diagnostics-notice"
          role="status"
          data-testid="recordings-blocked"
        >
          <span>{blockedReason}</span>
        </div>
      )}

      <DiagnosticsCard>
        <SectionHeading title="Recorded runs" count={loadedRuns.length} />
        <div className="diagnostics-recordings-actions">
          <Button
            type="button"
            className="diagnostics-action"
            data-testid="recordings-runs-refresh"
            disabled={blocked || runsBusy}
            onClick={() => void controller.loadRuns()}
          >
            Refresh runs
          </Button>
          {state.runs.status === "ready" && state.runs.nextCursor !== null && (
            <Button
              type="button"
              className="diagnostics-action"
              data-testid="recordings-runs-more"
              disabled={blocked || runsBusy}
              onClick={() =>
                void controller.loadRuns(
                  state.runs.status === "ready"
                    ? (state.runs.nextCursor ?? undefined)
                    : undefined,
                )
              }
            >
              Load more runs
            </Button>
          )}
        </div>

        {state.runs.status === "loading" && (
          <p className="diagnostics-status" role="status">
            Loading profiler runs…
          </p>
        )}

        {state.runs.status === "error" && (
          <div
            className="diagnostics-notice"
            data-tone="danger"
            role="alert"
            data-testid="recordings-runs-error"
          >
            <span>{state.runs.message}</span>
          </div>
        )}

        {state.runs.status === "ready" && (
          <>
            <StatGrid
              items={[
                [
                  "Recorded bytes",
                  formatBytes(state.runs.recorderStatus.bytes),
                ],
                ["Stored batches", `${state.runs.recorderStatus.batches}`],
                [
                  "Dropped batches",
                  `${state.runs.recorderStatus.loss.dropped_batches}`,
                  state.runs.recorderStatus.loss.dropped_batches > 0
                    ? "danger"
                    : undefined,
                ],
                [
                  "Admission bytes",
                  formatBytes(state.runs.recorderStatus.admission_bytes),
                ],
              ]}
            />
            {state.runs.error && (
              <div
                className="diagnostics-notice"
                data-tone="danger"
                role="alert"
              >
                <span>{state.runs.error}</span>
              </div>
            )}
          </>
        )}

        {loadedRuns.length === 0 && state.runs.status === "ready" ? (
          <p className="diagnostics-empty">No profiler runs recorded yet.</p>
        ) : (
          <ul
            className="diagnostics-rows diagnostics-recordings-run-list"
            data-testid="recordings-run-list"
          >
            {loadedRuns.map((item) => (
              <li
                key={item.run.run_id}
                className="diagnostics-recordings-row"
                data-testid={`recordings-run-${item.run.run_id}`}
              >
                <div className="diagnostics-recordings-row-head">
                  <span className="diagnostics-recordings-id">
                    {item.run.run_id}
                  </span>
                  <span className="diagnostics-recordings-meta">
                    {item.run.app} · {formatEventCount(item.events)} ·{" "}
                    {formatBytes(item.bytes)} · {formatBatchCount(item.batches)}{" "}
                    ·{" "}
                    {item.run.admission.incomplete ? "incomplete" : "complete"}
                  </span>
                </div>
                <div className="diagnostics-recordings-actions">
                  <Button
                    type="button"
                    className="diagnostics-action"
                    data-testid={`recordings-show-${item.run.run_id}`}
                    disabled={blocked}
                    onClick={() => void controller.showRun(item.run.run_id)}
                  >
                    Inspect
                  </Button>
                  <Button
                    type="button"
                    className="diagnostics-action"
                    data-testid={`recordings-export-${item.run.run_id}`}
                    disabled={blocked}
                    onClick={(event) =>
                      void controller.exportRun(
                        item.run.run_id,
                        undefined,
                        event.nativeEvent,
                      )
                    }
                  >
                    Export JSON
                  </Button>
                  <Button
                    type="button"
                    className="diagnostics-action"
                    disabled={blocked}
                    onClick={() => controller.setCompareBefore(item.run.run_id)}
                  >
                    Set Before
                  </Button>
                  <Button
                    type="button"
                    className="diagnostics-action"
                    disabled={blocked}
                    onClick={() => controller.setCompareAfter(item.run.run_id)}
                  >
                    Set After
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DiagnosticsCard>

      <RunSummaryPanel showState={state.show} copyText={copyText} />

      <ExportPanel
        exportState={state.exportState}
        blocked={blocked}
        canCopy={copyText !== undefined}
        onNextPage={(runId, cursor, event) =>
          void controller.exportRun(runId, cursor, event)
        }
        onCopy={() => void controller.copyExport()}
      />

      <DiagnosticsCard>
        <SectionHeading title="Compare runs" />
        <datalist id={runsListId}>
          {loadedRuns.map((item) => (
            <option key={item.run.run_id} value={item.run.run_id} />
          ))}
        </datalist>
        <div className="diagnostics-recordings-compare-grid">
          <Field>
            <FieldLabel>Before run ID</FieldLabel>
            <Input
              data-testid="recordings-compare-before"
              list={runsListId}
              placeholder="UUIDv4 before run"
              value={state.compareBefore}
              disabled={blocked || state.compare.status === "loading"}
              onChange={(event) =>
                controller.setCompareBefore(event.target.value)
              }
            />
          </Field>
          <Field>
            <FieldLabel>After run ID</FieldLabel>
            <Input
              data-testid="recordings-compare-after"
              list={runsListId}
              placeholder="UUIDv4 after run"
              value={state.compareAfter}
              disabled={blocked || state.compare.status === "loading"}
              onChange={(event) =>
                controller.setCompareAfter(event.target.value)
              }
            />
          </Field>
        </div>
        <div className="diagnostics-recordings-actions">
          <Button
            type="button"
            className="diagnostics-action"
            data-testid="recordings-compare-submit"
            disabled={blocked || state.compare.status === "loading"}
            onClick={(event) =>
              void controller.compareRuns(
                undefined,
                undefined,
                event.nativeEvent,
              )
            }
          >
            {state.compare.status === "loading" ? "Comparing…" : "Compare runs"}
          </Button>
        </div>
        <ComparePanel compareState={state.compare} />
      </DiagnosticsCard>

      <DiagnosticsCard>
        <SectionHeading title="Ingest recording batch" />
        <div className="diagnostics-recordings-form">
          <label className="diagnostics-recordings-meta" htmlFor={draftId}>
            IncomingRecordingBatch JSON ({formatBytes(draftBytes)} /{" "}
            {formatBytes(recordingLimits.batchBytes)})
          </label>
          <textarea
            id={draftId}
            className="diagnostics-recordings-textarea"
            data-testid="recordings-ingest-input"
            placeholder='{"schema_version":1,"batch_id":"...","run":{...},"events":[...]}'
            value={state.ingestDraft}
            disabled={blocked || state.ingest.status === "loading"}
            onChange={(event) => controller.setIngestDraft(event.target.value)}
          />
          <div className="diagnostics-recordings-actions">
            <Button
              type="button"
              className="diagnostics-action"
              data-testid="recordings-ingest-dry-run"
              disabled={blocked || state.ingest.status === "loading"}
              onClick={() => void controller.ingestBatch(true)}
            >
              Validate (dry run)
            </Button>
            <Button
              type="button"
              className="diagnostics-action"
              data-testid="recordings-ingest-submit"
              disabled={blocked || state.ingest.status === "loading"}
              onClick={() => void controller.ingestBatch(false)}
            >
              Ingest batch
            </Button>
          </div>
          {state.ingest.status === "error" && (
            <div
              className="diagnostics-notice"
              data-tone="danger"
              role="alert"
              data-testid="recordings-ingest-error"
            >
              <span>{state.ingest.message}</span>
              {state.ingest.recovery && (
                <p className="diagnostics-recordings-recovery">
                  {state.ingest.recovery}
                </p>
              )}
            </div>
          )}
          {state.ingest.status === "ready" && (
            <div
              className="diagnostics-notice"
              role="status"
              data-testid="recordings-ingest-receipt"
            >
              <span>
                {state.ingest.receipt.dry_run
                  ? "Dry run validated"
                  : "Batch stored"}{" "}
                ({state.ingest.receipt.events} events
                {state.ingest.receipt.duplicate ? ", duplicate" : ""}).
              </span>
            </div>
          )}
        </div>
      </DiagnosticsCard>
    </div>
  );
}
