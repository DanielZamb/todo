import type { DependencyGraph } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Icon } from "../shell/icons.tsx";
import type { Task } from "../tasks/commands.ts";
import { EnergyMeter } from "./graph-diagram.tsx";
import {
  chainSummary,
  chips,
  nodeSignal,
  type PanelList,
  panelLists,
  previewStatus,
  relation,
} from "./graph-presentation.ts";
import type {
  GraphStageActions,
  GraphStageViewProps,
} from "./graph-stage-types.ts";

type Id = Task["id"];
type Report = DependencyGraph["report"];

const taskOf = (report: Report, id: Id) =>
  report.nodes.find((entry) => entry.task.id === id);

function RelationRow({
  id,
  report,
  projects,
  actions,
  diagram,
}: {
  id: Id;
  report: Report;
  projects: ReadonlyMap<string, string>;
  actions: GraphStageActions;
  diagram: boolean;
}) {
  const entry = taskOf(report, id);
  if (!entry) return <li>{id}</li>;
  const project = entry.task.project_id
    ? projects.get(entry.task.project_id)
    : undefined;
  return (
    <li className="graph-row" data-state={nodeSignal(entry)} data-task-id={id}>
      <Button
        type="button"
        className="graph-row-open"
        onClick={() => actions.openTask(entry.task)}
      >
        <span className="graph-row-title">{entry.task.title}</span>
        <span className="graph-row-meta">
          {[entry.task.status, project].filter(Boolean).join(" · ")}
        </span>
      </Button>
      <Menu
        onOpenChange={(open, details) =>
          actions.rowMenuOpen(open, details.event)
        }
        onAction={(value, details) => {
          if (value === "show") actions.showDependencies(id, details.event);
          if (value === "expand") actions.expand(id, details.event);
        }}
      >
        <MenuTrigger aria-label={`Actions for ${entry.task.title}`}>
          <Icon name="more" />
        </MenuTrigger>
        <MenuContent>
          <MenuItem value="show">Show this Task's Dependencies</MenuItem>
          {diagram && <MenuItem value="expand">Expand in diagram</MenuItem>}
        </MenuContent>
      </Menu>
    </li>
  );
}

function List({
  list,
  report,
  projects,
  actions,
  diagram,
}: {
  list: PanelList;
  report: Report;
  projects: ReadonlyMap<string, string>;
  actions: GraphStageActions;
  diagram: boolean;
}) {
  return (
    <section className="graph-section" data-section={list.key}>
      <h3>
        {list.title} <span>· {list.ids.length}</span>
      </h3>
      {list.caption && <p className="graph-caption">{list.caption}</p>}
      {list.ids.length === 0 ? (
        <p className="quiet">None</p>
      ) : (
        <ul>
          {list.ids.map((id) => (
            <RelationRow
              key={id}
              id={id}
              report={report}
              projects={projects}
              actions={actions}
              diagram={diagram}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Card({
  report,
  state,
  projects,
  menuOpen,
  actions,
}: Pick<GraphStageViewProps, "state" | "projects" | "menuOpen" | "actions"> & {
  report: Report;
}) {
  const previewed =
    taskOf(report, state.selected) ?? taskOf(report, state.root);
  if (!previewed) return null;
  const { task } = previewed;
  const isRoot = task.id === state.root;
  const project = task.project_id ? projects.get(task.project_id) : undefined;
  const closed = task.status === "done" || task.status === "cancelled";
  return (
    <section
      className="graph-card"
      aria-label="Selected Task"
      data-state={closed ? "closed" : previewed.blocked ? "blocked" : "open"}
    >
      <p className="graph-label">{relation(report, state.root, task.id)}</p>
      <h3>{task.title}</h3>
      <div className="graph-signals">
        <span className="graph-pill" data-priority={task.priority}>
          {task.priority}
        </span>
        {task.energy ? (
          <span className="graph-energy">
            <EnergyMeter filled={task.energy} />
            Energy {task.energy}
          </span>
        ) : null}
        <span className="graph-status">{previewStatus(previewed)}</span>
        {project && <span className="quiet">{project}</span>}
      </div>
      <div className="graph-actions">
        <Button
          type="button"
          className="graph-primary"
          onClick={() => actions.openTask(task)}
        >
          Open Task
        </Button>
        {!isRoot && (
          <Button
            type="button"
            onClick={(event) =>
              actions.showDependencies(task.id, event.nativeEvent)
            }
          >
            Show its Dependencies
          </Button>
        )}
        {isRoot && actions.editDependencies ? (
          <Button
            type="button"
            onClick={(event) => actions.editDependencies?.(event.nativeEvent)}
          >
            Edit Dependencies…
          </Button>
        ) : (
          <Button
            type="button"
            aria-disabled="true"
            title={
              isRoot
                ? "Read-only session: reconnect with write access to edit"
                : "Show its Dependencies to edit"
            }
            onClick={(event) => event.preventDefault()}
          >
            Edit Dependencies…
          </Button>
        )}
        <Menu
          open={menuOpen}
          onOpenChange={(open, details) =>
            actions.setMenuOpen(open, details.event)
          }
          onAction={(value, details) => {
            if (value === "open") actions.openTask(task);
            if (value === "show")
              actions.showDependencies(task.id, details.event);
            if (value === "edit" && isRoot)
              actions.editDependencies?.(details.event);
          }}
        >
          <MenuTrigger aria-label="More actions for this Task">
            <Icon name="more" />
          </MenuTrigger>
          <MenuContent>
            <MenuItem value="open">Open Task</MenuItem>
            {!isRoot && <MenuItem value="show">Show its Dependencies</MenuItem>}
            <MenuItem
              value="edit"
              disabled={!isRoot || !actions.editDependencies}
            >
              Edit Dependencies…
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
      <p className="graph-hint quiet">
        Click a node to preview it. Double-click or press Enter to open it.
        Right-click for more.
      </p>
    </section>
  );
}

/** Detail side rail in the Dependency graph stage: preview card, longest chain, lists, Mermaid copy. */
export function Rail({
  report,
  chain,
  visible,
  state,
  projects,
  diagram,
  menuOpen,
  copied,
  actions,
}: Pick<
  GraphStageViewProps,
  | "chain"
  | "visible"
  | "state"
  | "projects"
  | "diagram"
  | "menuOpen"
  | "copied"
  | "actions"
> & { report: Report }) {
  const lists = panelLists(report);
  const summary = chainSummary(report, chain);
  return (
    <aside
      className="graph-rail"
      data-testid="dependency-graph-details"
      aria-label="Dependency details"
    >
      <Card
        report={report}
        state={state}
        projects={projects}
        menuOpen={menuOpen}
        actions={actions}
      />
      {summary && (
        <section
          className="graph-section graph-chain"
          data-section="longest-chain"
        >
          <h3>{summary.heading}</h3>
          <p className="graph-caption">{summary.caption}</p>
          <ol>
            {chain.map((id) => {
              const entry = taskOf(report, id);
              return (
                <li key={id} data-root={id === state.root || undefined}>
                  <Button
                    type="button"
                    title={entry?.task.title ?? id}
                    onClick={(event) => actions.preview(id, event.nativeEvent)}
                  >
                    <span className="graph-chain-title">
                      {entry?.task.title ?? id}
                    </span>
                    {entry?.task.energy ? (
                      <span className="graph-chain-energy">
                        {entry.task.energy}
                      </span>
                    ) : null}
                  </Button>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {lists.main.map((list) => (
        <List
          key={list.key}
          list={list}
          report={report}
          projects={projects}
          actions={actions}
          diagram={diagram}
        />
      ))}
      <Collapsible>
        <CollapsibleTrigger>
          <Icon name="chevronDown" />
          Graph details
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <section className="graph-section">
            <dl>
              <dt>Shape</dt>
              <dd>
                {chips(report).find((chip) => chip.kind === "shape")?.label}
              </dd>
              <dt>Depth</dt>
              <dd>{taskOf(report, state.root)?.depth ?? 0}</dd>
              <dt>Direct Dependencies</dt>
              <dd>{taskOf(report, state.root)?.in_degree ?? 0}</dd>
              <dt>Tasks blocked</dt>
              <dd>{taskOf(report, state.root)?.out_degree ?? 0}</dd>
            </dl>
          </section>
          {lists.details.map((list) => (
            <List
              key={list.key}
              list={list}
              report={report}
              projects={projects}
              actions={actions}
              diagram={diagram}
            />
          ))}
          <Button
            type="button"
            data-testid="dependency-graph-copy-mermaid"
            onClick={actions.copyMermaid}
          >
            {copied ? "Copied Mermaid" : "Copy as Mermaid"}
          </Button>
        </CollapsiblePanel>
      </Collapsible>
      <Collapsible>
        <CollapsibleTrigger>
          Tasks in diagram · {visible.length}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <ul className="graph-shown">
            {visible.map((id) => (
              <RelationRow
                key={id}
                id={id}
                report={report}
                projects={projects}
                actions={actions}
                diagram={diagram}
              />
            ))}
          </ul>
        </CollapsiblePanel>
      </Collapsible>
    </aside>
  );
}
