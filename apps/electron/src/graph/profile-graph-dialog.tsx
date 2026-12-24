import {
  type ProfileGraphReport,
  type ProfileSnapshot,
  profileGraph,
} from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { useMemo, useRef } from "react";
import type { Task } from "../tasks/commands.ts";
import { countTasks, nodeSignal, previewStatus } from "./graph-presentation.ts";
import { MoreList } from "./more-list.tsx";
import "../tasks/batch-dialogs.css";
import "./graph-rail.css";
import "./profile-graph-dialog.css";

type Entry = ProfileGraphReport["nodes"][number];

const energyText = ({
  energy,
  unweighted,
}: {
  readonly energy: number;
  readonly unweighted: number;
}) =>
  `Energy ${energy}${unweighted ? ` and ${countTasks(unweighted)} without Energy` : ""}`;

export function profileGraphLevels(report: ProfileGraphReport) {
  const levels = new Map<number, Entry[]>();
  for (const entry of report.nodes) {
    const level = levels.get(entry.level);
    if (level) level.push(entry);
    else levels.set(entry.level, [entry]);
  }
  return [...levels].sort(([a], [b]) => a - b);
}

function Row({
  entry,
  onOpenTask,
}: {
  readonly entry: Entry;
  readonly onOpenTask: (id: Task["id"], event: Event) => void;
}) {
  const { task } = entry;
  return (
    <li
      className="graph-row"
      data-state={nodeSignal(entry)}
      data-task-id={task.id}
    >
      <Button
        type="button"
        className="graph-row-open"
        onClick={(event) => onOpenTask(task.id, event.nativeEvent)}
      >
        <span className="graph-row-title">{task.title}</span>
        <span className="graph-row-meta">
          {[
            previewStatus(entry),
            task.energy ? `Energy ${task.energy}` : undefined,
            entry.critical ? "Critical path" : undefined,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </Button>
    </li>
  );
}

export function ProfileGraphBody({
  snapshot,
  onOpenTask,
  onClose,
}: {
  readonly snapshot: ProfileSnapshot;
  readonly onOpenTask: (id: Task["id"], event: Event) => void;
  readonly onClose: () => void;
}) {
  const report = useMemo(() => profileGraph(snapshot), [snapshot]);
  if (!report) return null;
  const { critical_path: path, nodes, edges, unlinked_tasks } = report;
  const chain = path.chain.flatMap((id) => snapshot.tasks.get(id) ?? []);
  const dependencies = `${edges.length} ${edges.length === 1 ? "Dependency" : "Dependencies"}`;
  return (
    <>
      <header className="bulk-dialog-header">
        <div>
          <DialogTitle>Profile Dependencies</DialogTitle>
          <DialogDescription className="bulk-dialog-subtitle">
            {nodes.length === 0
              ? "No Task in this Profile has a Dependency."
              : `${countTasks(nodes.length)}, ${dependencies}.`}
            {nodes.length > 0 && unlinked_tasks > 0
              ? ` ${countTasks(unlinked_tasks)} without Dependencies not shown.`
              : ""}
          </DialogDescription>
        </div>
      </header>
      <div className="profile-graph-scroll">
        {nodes.length > 0 && chain.length > 0 && (
          <section
            className="graph-section graph-chain"
            data-section="critical-path"
          >
            <h3>
              Critical path <span>· {chain.length}</span>
            </h3>
            <p className="graph-caption">{energyText(path)}</p>
            <MoreList items={chain} first={8} name="Critical path" ordered>
              {(task, index) => (
                <li key={task.id}>
                  <Button
                    type="button"
                    onClick={(event) => onOpenTask(task.id, event.nativeEvent)}
                  >
                    <span className="graph-chain-step" aria-hidden="true">
                      {index + 1}
                    </span>
                    <span className="graph-chain-title">{task.title}</span>
                    {task.energy ? (
                      <span
                        className="graph-chain-energy"
                        title={`Energy ${task.energy}`}
                      >
                        {task.energy}
                      </span>
                    ) : null}
                  </Button>
                </li>
              )}
            </MoreList>
          </section>
        )}
        {profileGraphLevels(report).map(([level, entries]) => (
          <section
            key={level}
            className="graph-section"
            data-section={`level-${level}`}
          >
            <h3>
              Level {level} <span>· {entries.length}</span>
            </h3>
            {level === 0 && (
              <p className="graph-caption">These depend on no other Task.</p>
            )}
            <MoreList items={entries} first={8} name={`Level ${level}`}>
              {(entry) => (
                <Row
                  key={entry.task.id}
                  entry={entry}
                  onOpenTask={onOpenTask}
                />
              )}
            </MoreList>
          </section>
        ))}
      </div>
      <footer>
        <Button type="button" className="shell-control" onClick={onClose}>
          Close
        </Button>
      </footer>
    </>
  );
}

/** The Dependencies of the whole Profile with its Critical path, `todo graph` without a Task. */
export function ProfileGraphDialog({
  open,
  snapshot,
  onOpenTask,
  onClose,
  returnFocus,
}: {
  readonly open: boolean;
  readonly snapshot: ProfileSnapshot;
  readonly onOpenTask: (id: Task["id"], event: Event) => void;
  readonly onClose: () => void;
  readonly returnFocus: () => HTMLElement | null;
}) {
  const focusStart = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogBackdrop className="bulk-backdrop" />
      <DialogContent
        className="bulk-dialog"
        data-testid="profile-graph-dialog"
        initialFocus={() => focusStart.current}
        finalFocus={returnFocus}
      >
        <div ref={focusStart} tabIndex={-1} className="bulk-dialog-body">
          {open && (
            <ProfileGraphBody
              snapshot={snapshot}
              onOpenTask={(id, event) => {
                onClose();
                onOpenTask(id, event);
              }}
              onClose={onClose}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
