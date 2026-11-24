import type {
  IntentOutcome,
  ProfileSnapshot,
  TaskQueryRow,
} from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Field } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Label } from "@ui-sdk/react/label";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { DesktopSession } from "../App.tsx";
import { MatchText } from "../search/match-text.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { BatchDependPanel } from "./batch-depend-dialog.tsx";
import { batchDependInteraction } from "./batch-depend-interactions.ts";
import type { Task } from "./commands.ts";
import {
  type DependencyDirection,
  dependencyChoices,
  drawnVersions,
} from "./dependency-choices.ts";
import {
  changeDirection,
  changeQuery,
  coversOperationPosition,
  type DependencyDialogState,
  dismissFailure,
  finishWrite,
  isAttempted,
  openDependencyDialog,
  pressWrite,
  readOnlyNotice,
  reload,
  rowDisabled,
  type SettledPosition,
  searchDrawnCandidates,
  shouldRefreshDrawnSnapshot,
  startWrite,
  writesHeld,
} from "./dependency-dialog-state.ts";
import {
  attemptedLine,
  dialogTitle,
  type FailureView,
  failureRole,
  warningView,
} from "./dependency-presentation.ts";
import { useTaskReceipt } from "./receipt.ts";
import { dialogContainer } from "./series-recurrence.tsx";
import { dependencyInteraction } from "./task-editor-interactions.ts";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
import "./dependency-dialog.css";

// The Dependency dialog (candidate 16's picker, dependency-dialog.tsx): "<Task> depends on…" or "blocks…", a search over the
// Profile's Tasks, a checkbox for each Task already linked and each candidate; checking adds the Dependency, unchecking removes
// it, and the change is saved at once. Every write is made on the dependent at the Version the dialog drew for it
// (dependency-choices.ts), so a Task that moved on meanwhile is refused as a Conflict, and Reload draws it as it is now.
export type DependencyEditing = {
  readonly session: DesktopSession;
  readonly snapshot: ProfileSnapshot;
  // The Task whose Dependencies these are.
  readonly task: Task;
  // This Task can be written to from here at all: online, no unsaved change, no Conflict, no unknown outcome.
  readonly canWrite: boolean;
  // A write on this Task is in flight, the dialog's own or the editor's: the Add button waits, and the open dialog holds its rows.
  readonly busy: boolean;
  // Why the Add button is off, as its title.
  readonly reason?: string;
  readonly profiler?: ShellProfiler;
};

export type DependencyDialogProps = Omit<
  DependencyEditing,
  "session" | "task"
> & {
  readonly session: Pick<DesktopSession, "queryTasks" | "submitTaskIntent">;
  readonly task: Task | undefined;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean, event: Event | undefined) => void;
  readonly hideTrigger?: boolean;
  readonly initial?: DependencyDialogState;
};

export function DependencyDialog(props: DependencyDialogProps): ReactNode {
  const controlled = props.open !== undefined;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlled
    ? Boolean(props.open && props.task)
    : uncontrolledOpen;
  const { surface, receipt } = useTaskReceipt<HTMLSpanElement>();
  useLayoutEffect(
    () => () => {
      receipt.current?.interaction.end("superseded");
      receipt.current = null;
    },
    [receipt],
  );
  return (
    <Dialog
      container={dialogContainer()}
      open={isOpen}
      onOpenChange={(next, details) => {
        if (!controlled || !next) {
          const interaction = taskInteraction(
            props.profiler,
            next ? dependencyInteraction.open : dependencyInteraction.close,
            details.event,
          );
          if (interaction)
            receipt.current = { interaction, outcome: "completed" };
        }
        if (!controlled) setUncontrolledOpen(next);
        props.onOpenChange?.(next, details.event);
      }}
    >
      {props.hideTrigger ? (
        <span ref={surface} className="dependency-dialog-anchor" />
      ) : (
        <span ref={surface} className="dependency-dialog-trigger">
          <DialogTrigger
            type="button"
            data-testid="dependency-add"
            disabled={!props.canWrite || props.busy || !props.task}
            title={props.canWrite && !props.busy ? undefined : props.reason}
          >
            <Icon name="add" />
            Add dependency
          </DialogTrigger>
        </span>
      )}
      {isOpen && props.task && (
        <DependencyDialogBody
          key={props.task.id}
          {...props}
          task={props.task}
        />
      )}
    </Dialog>
  );
}

// candidate 16's label (dependency-task-label.tsx): the Status, always, then the Project.
const statusLine = (task: Task, projects: ReadonlyMap<string, string>) =>
  [
    task.status === "cancelled" ? "Cancelled" : task.status,
    task.project_id === null ? undefined : projects.get(task.project_id),
  ]
    .filter(Boolean)
    .join(" · ");

export function DependencyDialogBody({
  session,
  snapshot,
  task: root,
  canWrite,
  busy,
  profiler,
  initial,
}: DependencyDialogProps & { readonly task: Task }) {
  const [state, setState] = useState<DependencyDialogState>(
    () => initial ?? openDependencyDialog(),
  );
  const [drawnSnapshot, setDrawnSnapshot] = useState(snapshot);
  const [awaitingPosition, setAwaitingPosition] =
    useState<SettledPosition | null>(null);
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const [batchMode, setBatchMode] = useState(false);
  const [candidates, setCandidates] = useState<readonly Task[]>([]);
  const [matches, setMatches] = useState<
    ReadonlyMap<Task["id"], TaskQueryRow["search_matches"]>
  >(new Map());
  const [searchFailure, setSearchFailure] = useState<string>();
  const write = useTaskWrite(session, root.profile_id, profiler);
  const batchWrite = useTaskWrite<HTMLDivElement>(
    session,
    root.profile_id,
    profiler,
  );
  const search = useRef<HTMLInputElement>(null);
  const names = useId();
  const projects = new Map(
    drawnSnapshot.catalog.projects.map(({ id, name }) => [id as string, name]),
  );
  const refreshFrom = useCallback((next: ProfileSnapshot) => {
    setDrawnSnapshot(next);
    setAwaitingPosition(null);
  }, []);

  useEffect(() => {
    if (shouldRefreshDrawnSnapshot(snapshot, awaitingPosition))
      refreshFrom(snapshot);
  }, [snapshot, awaitingPosition, refreshFrom]);

  const { query } = state;
  useEffect(() => {
    let current = true;
    const run = setTimeout(
      () => {
        void searchDrawnCandidates(
          session,
          snapshot,
          drawnSnapshot,
          query,
        ).then((outcome) => {
          if (!current || !outcome) return;
          if (outcome.kind === "list") {
            setCandidates(outcome.tasks);
            setMatches(outcome.matches);
            setSearchFailure(undefined);
          } else {
            setSearchFailure(outcome.message);
          }
        });
      },
      query ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(run);
    };
  }, [query, session, snapshot, drawnSnapshot]);

  const rootNow = drawnSnapshot.tasks.get(root.id) ?? root;
  const choices = dependencyChoices(
    drawnSnapshot,
    root.id,
    state.direction,
    candidates,
  );
  const drawn = drawnVersions(rootNow, choices);
  const tasks = [rootNow, ...choices.map(({ task }) => task)];
  const writing = { canWrite, busy };

  function toggle(candidate: Task, checked: boolean, event: Event | undefined) {
    const press = pressWrite(state, {
      canWrite: !writesHeld(writing),
      drawn,
      root: root.id,
      candidate: candidate.id,
      checked,
    });
    if (!press) return;
    const { call, dependent } = press;
    const sent = write.submit(
      call,
      dependent,
      dependencyInteraction.toggle,
      event,
      undefined,
      (outcome: IntentOutcome) => {
        if (outcome.kind === "settled") {
          const live = latestSnapshot.current;
          if (coversOperationPosition(live.through, outcome.operation_position))
            refreshFrom(live);
          else setAwaitingPosition(outcome.operation_position);
        }
        setState((now) =>
          finishWrite(now, {
            candidate: candidate.id,
            checked,
            dependent,
            task: candidate,
            outcome,
            tasks,
          }),
        );
      },
    );
    if (sent) setState((now) => startWrite(now, candidate.id, checked));
  }

  const direction = (next: DependencyDirection) =>
    setState((now) => changeDirection(now, next));

  function openBatch(event: Event | undefined) {
    if (busy || state.pending.size > 0) return;
    const interaction = taskInteraction(
      profiler,
      batchDependInteraction.review,
      event,
    );
    if (interaction)
      batchWrite.receipt.current = { interaction, outcome: "completed" };
    setBatchMode(true);
  }

  function closeBatch(event: Event | undefined) {
    if (batchWrite.state.kind === "pending") return;
    const interaction = taskInteraction(
      profiler,
      batchDependInteraction.cancel,
      event,
    );
    if (interaction)
      batchWrite.receipt.current = { interaction, outcome: "completed" };
    batchWrite.reset();
    setBatchMode(false);
  }

  return (
    <>
      <DialogBackdrop className="dependency-backdrop" />
      <DialogContent
        ref={batchWrite.surface}
        className={
          batchMode
            ? "dependency-dialog batch-depend-dialog"
            : "dependency-dialog"
        }
        data-testid={batchMode ? "batch-depend-dialog" : "dependency-picker"}
        initialFocus={() => (batchMode ? null : search.current)}
      >
        {batchMode ? (
          <BatchDependPanel
            snapshot={snapshot}
            root={rootNow}
            canWrite={canWrite}
            busy={busy}
            profiler={profiler}
            write={batchWrite}
            onBack={closeBatch}
          />
        ) : (
          <>
            <header>
              <DialogTitle title={dialogTitle(rootNow.title, state.direction)}>
                {dialogTitle(rootNow.title, state.direction)}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Choose Tasks in this Profile. Changes save immediately.
              </DialogDescription>
            </header>
            <SegmentedControl
              aria-label="Dependency direction"
              value={state.direction}
              onValueChange={(next) => {
                if (next === "dependsOn" || next === "blocks") direction(next);
              }}
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="dependsOn">
                Depends on
              </SegmentedControlItem>
              <SegmentedControlItem value="blocks">Blocks</SegmentedControlItem>
            </SegmentedControl>
            <Field>
              <Input
                ref={search}
                aria-label="Search Tasks in this Profile"
                placeholder="Search Tasks in this Profile"
                maxLength={200}
                defaultValue={state.query}
                onChange={(event) => {
                  const text = event.target.value;
                  setState((now) => changeQuery(now, text));
                }}
              />
            </Field>
            <div className="dependency-notices">
              {state.failure && (
                <Failure
                  view={state.failure}
                  attempted={state.attempted}
                  onReload={() => {
                    refreshFrom(latestSnapshot.current);
                    setState(reload);
                  }}
                  onDismiss={() => {
                    setState(dismissFailure);
                    search.current?.focus();
                  }}
                />
              )}
              {searchFailure && (
                <p role="status" className="dependency-search-failure">
                  {searchFailure}
                </p>
              )}
              {state.warnings.map((warning) => {
                const view = warningView(warning, tasks);
                return (
                  <div
                    key={`${warning.code}:${warning.dependent_id}`}
                    role="status"
                    className="dependency-warning"
                  >
                    <p>{view.message}</p>
                    {view.path.length > 0 && (
                      <ol className="dependency-witness">
                        {view.path.map(({ id, title }) => (
                          <li key={id}>{title}</li>
                        ))}
                      </ol>
                    )}
                  </div>
                );
              })}
              {state.notice && <p role="status">{state.notice}</p>}
            </div>
            <div className="dependency-scroll">
              {readOnlyNotice(writing) && (
                <p role="status">
                  Dependencies are read-only while offline or writes are
                  unavailable.
                </p>
              )}
              {choices.length === 0 && (
                <p className="dependency-empty">No matching Tasks</p>
              )}
              <ul className="dependency-choices">
                {choices.map(({ task, checked }) => {
                  const pending = state.pending.has(task.id);
                  return (
                    <li key={task.id}>
                      <Label
                        className="dependency-choice"
                        data-pending={pending || undefined}
                        aria-busy={pending || undefined}
                      >
                        <Checkbox
                          data-testid={`dependency-choice-${task.id}`}
                          aria-labelledby={`${names}-title-${task.id}`}
                          aria-describedby={`${names}-meta-${task.id}`}
                          checked={state.pending.get(task.id) ?? checked}
                          disabled={
                            writesHeld(writing) ||
                            rowDisabled(state, root.id, task.id)
                          }
                          aria-invalid={
                            isAttempted(state, task.id) || undefined
                          }
                          data-failure-role={
                            state.failure && isAttempted(state, task.id)
                              ? failureRole(state.failure.kind)
                              : undefined
                          }
                          onCheckedChange={(next, details) =>
                            toggle(task, next === true, details.event)
                          }
                        >
                          <CheckboxIndicator>
                            <Icon name="check" />
                          </CheckboxIndicator>
                        </Checkbox>
                        <span className="dependency-choice-text">
                          <span
                            className="dependency-choice-title"
                            id={`${names}-title-${task.id}`}
                          >
                            <MatchText
                              text={task.title}
                              field="title"
                              matches={matches.get(task.id)}
                            />
                          </span>
                          <span
                            className="dependency-choice-meta"
                            id={`${names}-meta-${task.id}`}
                          >
                            {statusLine(task, projects)}
                          </span>
                        </span>
                        {pending && (
                          <span
                            className="dependency-choice-busy"
                            role="status"
                          >
                            Updating
                          </span>
                        )}
                      </Label>
                    </li>
                  );
                })}
              </ul>
            </div>
            <footer>
              <p className="dependency-save-hint">Changes save immediately.</p>
              <span className="dependency-footer-actions">
                <Button
                  type="button"
                  className="dependency-batch-trigger"
                  data-testid="dependency-batch-open"
                  disabled={busy || state.pending.size > 0}
                  onClick={(event) => openBatch(event.nativeEvent)}
                >
                  Batch…
                </Button>
                <DialogClose data-testid="dependency-picker-close">
                  Close
                </DialogClose>
              </span>
            </footer>
          </>
        )}
      </DialogContent>
    </>
  );
}

// A write that did not settle: what happened to which Task, why, and the Tasks the reason names. A Conflict is answered by
// Reload, which draws the Task as it is now; the others are dismissed.
export function Failure({
  view,
  attempted,
  onReload,
  onDismiss,
}: {
  view: FailureView;
  attempted: DependencyDialogState["attempted"];
  onReload: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="dependency-failure"
      data-kind={view.kind}
      data-role={failureRole(view.kind)}
    >
      <p>
        {attempted && (
          <span
            className="dependency-failure-attempted"
            title={attempted.task.title}
          >
            {attemptedLine(attempted.action, attempted.task.title)}{" "}
          </span>
        )}
        <span>{view.message}</span>
      </p>
      {view.advice && <p>{view.advice}</p>}
      {view.witnesses.length > 0 && (
        <ol className="dependency-witness" data-loop={view.loop}>
          {view.witnesses.map(({ id, title, status }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a loop names the same Task twice, once as its start and once as its end
            <li key={`${id}:${index}`} title={title}>
              {view.loop && index > 0 && <span aria-hidden="true">→ </span>}
              {title}
              {status && ` · ${status === "cancelled" ? "Cancelled" : status}`}
            </li>
          ))}
        </ol>
      )}
      {view.kind === "conflict" ? (
        <Button
          type="button"
          data-testid="dependency-reload"
          onClick={onReload}
        >
          Reload
        </Button>
      ) : (
        <Button
          type="button"
          className="dependency-failure-dismiss"
          aria-label="Dismiss"
          onClick={onDismiss}
        >
          <Icon name="close" />
        </Button>
      )}
    </div>
  );
}
