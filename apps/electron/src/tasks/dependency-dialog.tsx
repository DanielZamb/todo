import type { IntentOutcome, ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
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
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  DesktopBridge,
  DesktopShellBridge,
} from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { BatchDependPanel } from "./batch-depend-dialog.tsx";
import { batchDependInteraction } from "./batch-depend-interactions.ts";
import type { Task } from "./commands.ts";
import {
  type DependencyDirection,
  dependencyChoices,
  drawnVersions,
  isInitialDependencyEdge,
} from "./dependency-choices.ts";
import {
  DependencyChoiceRow,
  DependencyDirectionControl,
  Failure,
} from "./dependency-dialog-rows.tsx";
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
  shouldRefreshDrawnSnapshot,
  startWrite,
  writesHeld,
} from "./dependency-dialog-state.ts";
import {
  dialogTitle,
  failureRole,
  warningView,
} from "./dependency-presentation.ts";
import { useDependencySearch } from "./dependency-search.ts";
import { useGrowingList } from "./growing-list.ts";
import { useTaskReceipt } from "./receipt.ts";
import { latestCallback } from "./row-props.ts";
import { dialogContainer } from "./series-recurrence.tsx";
import { dependencyInteraction } from "./task-editor-interactions.ts";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
import "./dependency-dialog.css";

export { Failure };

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
  readonly desktop?: DesktopShellBridge;
  readonly fileChooser?: DesktopBridge["fileChooser"];
  readonly clipboard?: DesktopBridge["clipboard"];
  readonly onDialogOpen?: (open: boolean) => void;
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
  const { onDialogOpen } = props;
  useEffect(() => {
    onDialogOpen?.(isOpen);
    return () => onDialogOpen?.(false);
  }, [onDialogOpen, isOpen]);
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
  let activeDrawnSnapshot = drawnSnapshot;
  if (shouldRefreshDrawnSnapshot(snapshot, awaitingPosition)) {
    activeDrawnSnapshot = snapshot;
    setDrawnSnapshot(snapshot);
    setAwaitingPosition(null);
  }
  const latestSnapshot = useRef(snapshot);
  latestSnapshot.current = snapshot;
  const [batchMode, setBatchMode] = useState(false);
  const searchEvent = useRef<Event | undefined>(undefined);
  const write = useTaskWrite(session, root.profile_id, profiler);
  const batchWrite = useTaskWrite<HTMLDivElement>(
    session,
    root.profile_id,
    profiler,
  );
  const dialogSurfaceRef = useCallback(
    (node: HTMLDivElement | null) => {
      batchWrite.surface.current = node;
      write.surface.current = node;
    },
    [batchWrite.surface, write.surface],
  );
  const search = useRef<HTMLInputElement>(null);
  const names = useId();
  const projects = useMemo(
    () =>
      new Map(
        activeDrawnSnapshot.catalog.projects.map(({ id, name }) => [
          id as string,
          name,
        ]),
      ),
    [activeDrawnSnapshot.catalog.projects],
  );
  const refreshFrom = useCallback((next: ProfileSnapshot) => {
    setDrawnSnapshot(next);
    setAwaitingPosition(null);
  }, []);

  const { query } = state;
  const { candidates, matches, searchFailure } = useDependencySearch({
    session,
    snapshot,
    drawnSnapshot: activeDrawnSnapshot,
    rootId: root.id,
    query,
    profiler,
    surface: batchWrite.surface,
    inputEventRef: searchEvent,
  });

  const rootNow = activeDrawnSnapshot.tasks.get(root.id) ?? root;
  const choices = useMemo(
    () =>
      dependencyChoices(
        activeDrawnSnapshot,
        root.id,
        state.direction,
        candidates,
      ),
    [activeDrawnSnapshot, root.id, state.direction, candidates],
  );
  const drawn = useMemo(
    () => drawnVersions(rootNow, choices),
    [rootNow, choices],
  );
  const tasks = useMemo(
    () => [rootNow, ...choices.map(({ task }) => task)],
    [rootNow, choices],
  );
  const rows = useGrowingList(choices.length, `${state.direction} ${query}`);
  const partial = rows.shown < choices.length;
  const writing = { canWrite, busy };
  const held = writesHeld(writing);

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
      checked && isInitialDependencyEdge(activeDrawnSnapshot, root.id)
        ? dependencyInteraction.initialEdge
        : dependencyInteraction.toggle,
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

  const [toggleCallback] = useState(() => latestCallback(toggle));
  useLayoutEffect(() => {
    toggleCallback.update(toggle);
  });

  const direction = useCallback(
    (next: DependencyDirection) =>
      setState((now) => changeDirection(now, next)),
    [],
  );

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
        ref={dialogSurfaceRef}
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
            <DependencyDirectionControl
              direction={state.direction}
              onDirection={direction}
            />
            <Field>
              <Input
                ref={search}
                aria-label="Search Tasks in this Profile"
                placeholder="Search Tasks in this Profile"
                maxLength={200}
                defaultValue={state.query}
                onChange={(event) => {
                  const text = event.target.value;
                  searchEvent.current = event.nativeEvent;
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
            <div className="dependency-scroll" onScroll={rows.onScroll}>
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
                {choices
                  .slice(0, rows.shown)
                  .map(({ task, checked }, index) => {
                    const attempted = isAttempted(state, task.id);
                    return (
                      <DependencyChoiceRow
                        key={task.id}
                        task={task}
                        checked={state.pending.get(task.id) ?? checked}
                        pending={state.pending.has(task.id)}
                        disabled={held || rowDisabled(state, root.id, task.id)}
                        attempted={attempted}
                        attemptRole={
                          state.failure && attempted
                            ? failureRole(state.failure.kind)
                            : undefined
                        }
                        matches={matches.get(task.id)}
                        names={names}
                        meta={statusLine(task, projects)}
                        position={partial ? index + 1 : undefined}
                        setSize={partial ? choices.length : undefined}
                        onToggle={toggleCallback.call}
                      />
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
