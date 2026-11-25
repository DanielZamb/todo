import { type Task as ContractTask, taskDisplayFields } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { memo, type Ref } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { Task } from "./commands.ts";
import type { DependencyEditing } from "./dependency-dialog.tsx";
import {
  type DependencyLists,
  type RelationRow,
  relationCount,
} from "./dependency-lists.ts";
import { DependencySummary, type OpenGraph } from "./dependency-summary.tsx";
import { HistoryPanel } from "./history-panel.tsx";
import type { HistoryContext } from "./history-record.tsx";
import { sameEditing, TaskDetailsValue } from "./task-details-values.tsx";
import type { HistoryRevertControl } from "./use-history-revert.ts";
import type { History } from "./use-task-history.ts";
import "./task-detail-tabs.css";

export const detailTabs = ["attachments", "dependencies", "history"] as const;
export type DetailTab = (typeof detailTabs)[number];

export const isDetailTab = (value: unknown): value is DetailTab =>
  detailTabs.includes(value as DetailTab);

// What choosing a tab asks of the History hook: leaving History releases its entries, choosing it reads them. Choosing
// the tab that is already shown changes nothing.
export function tabSwitch(from: DetailTab, to: DetailTab) {
  return {
    changed: from !== to,
    release: from !== to && from === "history",
    watch: from !== to && to === "history",
  };
}

// The full History view open beside the details (Wide) puts the History tab on show, whichever tab was chosen before; the
// tab to select, or none when it is already the one.
export const tabForView = (
  viewOpen: boolean,
  compact: boolean,
  tab: DetailTab,
): DetailTab | undefined =>
  viewOpen && !compact && tab !== "history" ? "history" : undefined;

const attachmentsField = taskDisplayFields.find(
  ({ kind }) => kind === "attachments",
);

// What the tab strip needs from the History hook: the entries the tab draws, whether History can be read now, and the
// arrow that opens the full view.
export type HistoryTab = {
  allowed: boolean;
  entries: History | undefined;
  context: HistoryContext;
  result: Ref<HTMLDivElement>;
  open: (event: Event, trigger: HTMLElement) => void;
  retry?: (event: Event) => void;
  // The full view is open beside the details: the History tab is the one selected while it is.
  viewOpen: boolean;
  revert?: HistoryRevertControl;
};

// Candidate 16's tab strip, below Effort (DESIGN.md: "History and Dependencies are tabs in the detail panel"):
// Attachments, Dependencies with the number of relations, and History. The arrow at the end opens the History view on
// the History tab and the Dependency graph on the Dependencies tab; it is not on Attachments. The graph is not built
// yet, so its arrow is drawn disabled with the reason.
type TaskDetailTabsProps = {
  task: Task;
  catalog: Parameters<typeof TaskDetailsValue>[0]["catalog"];
  tab: DetailTab;
  onTab: (tab: DetailTab, event: Event | undefined) => void;
  relations: DependencyLists;
  history: HistoryTab;
  openNeighbour: (row: RelationRow, trigger: HTMLElement, event: Event) => void;
  openGraph?: OpenGraph;
  copyText: DesktopBridge["copyText"];
  profiler?: ShellProfiler;
  dependencyEditing?: DependencyEditing;
  attachmentsEditing?: DependencyEditing;
};

function sameDetailTabsProps(
  prev: TaskDetailTabsProps,
  next: TaskDetailTabsProps,
): boolean {
  if (
    prev.task !== next.task ||
    prev.catalog !== next.catalog ||
    prev.tab !== next.tab ||
    prev.relations !== next.relations ||
    prev.history.allowed !== next.history.allowed ||
    prev.history.entries !== next.history.entries ||
    prev.history.context !== next.history.context ||
    prev.history.viewOpen !== next.history.viewOpen ||
    prev.history.revert !== next.history.revert ||
    prev.copyText !== next.copyText ||
    prev.profiler !== next.profiler ||
    Boolean(prev.openGraph) !== Boolean(next.openGraph)
  ) {
    return false;
  }
  if (next.tab === "attachments") {
    return sameEditing(
      prev.attachmentsEditing ?? prev.dependencyEditing,
      next.attachmentsEditing ?? next.dependencyEditing,
    );
  }
  if (next.tab === "dependencies") {
    return sameEditing(prev.dependencyEditing, next.dependencyEditing);
  }
  return true;
}

export const TaskDetailTabs = memo(function TaskDetailTabs({
  task,
  catalog,
  tab,
  onTab,
  relations,
  history,
  openNeighbour,
  openGraph,
  copyText,
  profiler,
  dependencyEditing,
  attachmentsEditing,
}: TaskDetailTabsProps) {
  const attached = task.attachments?.length ?? 0;
  const related = relationCount(relations);
  return (
    <Tabs
      className="task-detail-tabs"
      value={tab}
      onValueChange={(value, details) => {
        if (isDetailTab(value)) onTab(value, details.event);
      }}
    >
      <div className="task-detail-tabs-head">
        <TabsList aria-label="More about this Task">
          <TabsTab value="attachments">
            Attachments
            {attached > 0 && <span className="tab-count">{attached}</span>}
          </TabsTab>
          <TabsTab value="dependencies">
            Dependencies
            {related > 0 && <span className="tab-count">{related}</span>}
          </TabsTab>
          <TabsTab value="history">History</TabsTab>
        </TabsList>
        {tab === "history" && (
          <Button
            className="shell-control task-detail-tab-open"
            aria-label="Open History view"
            title="Open History view"
            disabled={!history.allowed}
            onClick={(event) =>
              history.open(event.nativeEvent, event.currentTarget)
            }
          >
            <Icon name="open" />
          </Button>
        )}
        {tab === "dependencies" &&
          (openGraph ? (
            <Button
              className="shell-control task-detail-tab-open"
              aria-label="Open Dependency graph"
              title="Open Dependency graph"
              onClick={(event) =>
                openGraph(event.nativeEvent, event.currentTarget)
              }
            >
              <Icon name="open" />
            </Button>
          ) : (
            <Button
              className="shell-control task-detail-tab-open"
              aria-label="Open Dependency graph"
              title="Not available yet"
              aria-disabled="true"
              onClick={(event) => event.preventDefault()}
            >
              <Icon name="open" />
            </Button>
          ))}
      </div>
      <TabsPanel value="attachments" keepMounted>
        <div className="task-detail-attachments">
          {attachmentsField && (
            <TaskDetailsValue
              field={attachmentsField}
              task={task as ContractTask}
              catalog={catalog}
              profiler={profiler}
              attachments={attachmentsEditing ?? dependencyEditing}
              returnRecurrenceFocus={() => null}
            />
          )}
        </div>
      </TabsPanel>
      <TabsPanel value="dependencies">
        <DependencySummary
          lists={relations}
          open={openNeighbour}
          copyText={copyText}
          profiler={profiler}
          editing={dependencyEditing}
          openGraph={openGraph}
        />
      </TabsPanel>
      <TabsPanel value="history">
        <HistoryPanel
          history={history.entries}
          allowed={history.allowed}
          context={history.context}
          result={history.result}
          revert={history.revert}
          onRetry={history.retry}
          profiler={profiler}
        />
      </TabsPanel>
    </Tabs>
  );
}, sameDetailTabsProps);
