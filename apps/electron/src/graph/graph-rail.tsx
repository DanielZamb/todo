import type { DependencyGraph, TaskQueryRow } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Input, InputGroup } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { useRef } from "react";
import { DescriptionMatch, MatchText } from "../search/match-text.tsx";
import { Icon } from "../shell/icons.tsx";
import type { Task } from "../tasks/commands.ts";
import { EnergyMeter } from "./graph-diagram.tsx";
import {
  chainSummary,
  chips,
  countTasks,
  nodeSignal,
  panelLists,
  previewStatus,
  relation,
  sectionFlowCue,
} from "./graph-presentation.ts";
import { GraphFlowStoryCard } from "./graph-story.tsx";
import { MoreList } from "./more-list.tsx";
import "./graph-story.css";
import {
  evaluateGraphSearch,
  type FilteredPanelList,
  filterGraphPanelLists,
  filterGraphTaskIds,
  GRAPH_SEARCH_EMPTY,
  graphListEmptyMessage,
  handleGraphSearchKeyDown,
  isGraphSearchActive,
  matchesForGraphTask,
  shouldShowGraphSearch,
} from "./graph-search.ts";
import type {
  GraphStageActions,
  GraphStageViewProps,
} from "./graph-stage-types.ts";

type Id = Task["id"];

/** Rows a section starts with. A search shows more of them: its matches are what the person asked for. */
const firstRows = (searching: boolean) => (searching ? 50 : 5);
type Report = DependencyGraph["report"];

const taskOf = (report: Report, id: Id) =>
  report.nodes.find((entry) => entry.task.id === id);

function RelationRow({
  id,
  report,
  projects,
  actions,
  diagram,
  matches,
}: {
  id: Id;
  report: Report;
  projects: ReadonlyMap<string, string>;
  actions: GraphStageActions;
  diagram: boolean;
  matches?: TaskQueryRow["search_matches"];
}) {
  const entry = taskOf(report, id);
  if (!entry) return <li>{id}</li>;
  const edit = actions.editGate(id);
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
        <span className="graph-row-title">
          <MatchText text={entry.task.title} field="title" matches={matches} />
        </span>
        {matches && matches.length > 0 && (
          <DescriptionMatch task={{ ...entry.task, search_matches: matches }} />
        )}
        <span className="graph-row-meta">
          {[
            previewStatus(entry),
            entry.task.energy ? `Energy ${entry.task.energy}` : undefined,
            project,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </Button>
      <Menu
        onOpenChange={(open, details) =>
          actions.rowMenuOpen(open, details.event)
        }
        onAction={(value, details) => {
          if (value === "show") actions.showDependencies(id, details.event);
          if (value === "edit" && edit.allowed)
            actions.editDependencies(id, details.event);
          if (value === "expand") actions.expand(id, details.event);
        }}
      >
        <MenuTrigger aria-label={`Actions for ${entry.task.title}`}>
          <Icon name="more" />
        </MenuTrigger>
        <MenuContent>
          <MenuItem value="show">Show this Task's Dependencies</MenuItem>
          <MenuItem
            value="edit"
            disabled={!edit.allowed}
            title={edit.allowed ? undefined : edit.reason}
          >
            Add dependency…
          </MenuItem>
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
  searchActive,
  matchesByTask,
}: {
  list: FilteredPanelList;
  report: Report;
  projects: ReadonlyMap<string, string>;
  actions: GraphStageActions;
  diagram: boolean;
  searchActive: boolean;
  matchesByTask: (id: Id) => TaskQueryRow["search_matches"];
}) {
  const emptyMessage = graphListEmptyMessage(
    list.originalCount,
    list.ids.length,
    searchActive,
  );
  const cue = sectionFlowCue(list.key);
  return (
    <section className="graph-section" data-section={list.key}>
      <div className="graph-section-head">
        <h3>
          {list.title} <span>· {list.ids.length}</span>
        </h3>
        {cue && (
          <span className="graph-flow-cue" data-flow={cue.flow}>
            {cue.label}
          </span>
        )}
      </div>
      {list.caption && <p className="graph-caption">{list.caption}</p>}
      {emptyMessage !== undefined ? (
        <p
          className={
            emptyMessage === GRAPH_SEARCH_EMPTY
              ? "quiet graph-search-empty"
              : "quiet"
          }
        >
          {emptyMessage}
        </p>
      ) : (
        <MoreList
          key={searchActive ? "search" : "all"}
          items={list.ids}
          first={firstRows(searchActive)}
          name={list.title}
        >
          {(id) => (
            <RelationRow
              key={id}
              id={id}
              report={report}
              projects={projects}
              actions={actions}
              diagram={diagram}
              matches={matchesByTask(id)}
            />
          )}
        </MoreList>
      )}
    </section>
  );
}

function Card({
  report,
  chain,
  state,
  projects,
  menuOpen,
  actions,
}: Pick<
  GraphStageViewProps,
  "chain" | "state" | "projects" | "menuOpen" | "actions"
> & {
  report: Report;
}) {
  const previewed =
    taskOf(report, state.selected) ?? taskOf(report, state.root);
  if (!previewed) return null;
  const { task } = previewed;
  const isRoot = task.id === state.root;
  const onChain = chain.length >= 2 && chain.includes(task.id);
  const edit = actions.editGate(task.id);
  const project = task.project_id ? projects.get(task.project_id) : undefined;
  const closed = task.status === "done" || task.status === "cancelled";
  return (
    <section
      className="graph-card"
      aria-label="Selected Task"
      data-state={closed ? "closed" : previewed.blocked ? "blocked" : "open"}
      data-priority={task.priority}
      data-path={onChain || undefined}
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
          data-variant="solid"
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
        {edit.allowed ? (
          <Button
            type="button"
            onClick={(event) =>
              actions.editDependencies(task.id, event.nativeEvent)
            }
          >
            Edit Dependencies…
          </Button>
        ) : (
          <Button
            type="button"
            aria-disabled="true"
            aria-describedby={
              edit.kind === "dirty" ? "graph-edit-dirty-reason" : undefined
            }
            title={edit.reason}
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
            if (value === "edit" && edit.allowed)
              actions.editDependencies(task.id, details.event);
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
              disabled={!edit.allowed}
              title={edit.allowed ? undefined : edit.reason}
            >
              Add dependency…
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {!edit.allowed && edit.kind === "dirty" && (
        <p
          id="graph-edit-dirty-reason"
          className="graph-hint quiet"
          data-testid="dependency-graph-edit-reason"
        >
          {edit.reason}
        </p>
      )}
      <p className="graph-hint quiet">
        Click a node to preview it. Double-click or press Enter to open it.
        Right-click to edit its Dependencies.
      </p>
    </section>
  );
}

/** Detail side rail in the Dependency graph stage: preview card, search, longest chain, lists, Mermaid copy. */
export function Rail({
  report,
  chain,
  visible,
  state,
  searchQuery,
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
  | "searchQuery"
  | "projects"
  | "diagram"
  | "menuOpen"
  | "copied"
  | "actions"
> & { report: Report }) {
  const lists = panelLists(report);
  const summary = chainSummary(report, chain);
  const showSearch = shouldShowGraphSearch(visible.length);
  const searchResult = evaluateGraphSearch(
    report.nodes,
    visible.length,
    searchQuery,
  );
  const searchActive = isGraphSearchActive(searchResult);
  const mainLists = filterGraphPanelLists(lists.main, searchResult);
  const detailLists = filterGraphPanelLists(lists.details, searchResult);
  const filteredVisible = filterGraphTaskIds(visible, searchResult);
  const visibleEmpty = graphListEmptyMessage(
    visible.length,
    filteredVisible.length,
    searchActive,
  );
  const matchesByTask = (id: Id) => matchesForGraphTask(searchResult, id);
  const searchInputRef = useRef<HTMLInputElement>(null);

  return (
    <aside
      className="graph-rail"
      data-testid="dependency-graph-details"
      aria-label="Dependency details"
    >
      <Card
        report={report}
        chain={chain}
        state={state}
        projects={projects}
        menuOpen={menuOpen}
        actions={actions}
      />
      <GraphFlowStoryCard
        report={report}
        copied={copied}
        onCopyMermaid={actions.copyMermaid}
      />
      {summary && (
        <section
          className="graph-section graph-chain"
          data-section="longest-chain"
        >
          <h3>{summary.heading}</h3>
          <p className="graph-caption">{summary.caption}</p>
          <MoreList
            key={state.root}
            items={chain}
            first={firstRows(false)}
            name="Longest chain"
            ordered
          >
            {(id, index) => {
              const entry = taskOf(report, id);
              return (
                <li key={id} data-root={id === state.root || undefined}>
                  <Button
                    type="button"
                    title={entry?.task.title ?? id}
                    onClick={(event) => actions.preview(id, event.nativeEvent)}
                  >
                    <span className="graph-chain-step" aria-hidden="true">
                      {index + 1}
                    </span>
                    <span className="graph-chain-title">
                      {entry?.task.title ?? id}
                    </span>
                    {id === state.root && (
                      <span className="graph-chain-root-tag">This Task</span>
                    )}
                    {entry?.task.energy ? (
                      <span className="graph-chain-energy">
                        {entry.task.energy}
                      </span>
                    ) : null}
                  </Button>
                </li>
              );
            }}
          </MoreList>
        </section>
      )}
      {showSearch && (
        <div className="graph-search" data-testid="dependency-graph-search">
          <InputGroup className="graph-search-field">
            <Icon name="search" />
            <Input
              ref={searchInputRef}
              type="search"
              aria-label="Search these Tasks"
              placeholder="Search these Tasks"
              maxLength={200}
              spellCheck={false}
              value={searchQuery}
              onValueChange={(next) => actions.setSearchQuery(next)}
              onKeyDown={(event) => {
                handleGraphSearchKeyDown(
                  event,
                  searchQuery,
                  actions.setSearchQuery,
                );
              }}
            />
            {searchQuery.length > 0 && (
              <Button
                type="button"
                className="graph-search-clear"
                aria-label="Clear search"
                title="Clear search"
                onClick={() => {
                  actions.setSearchQuery("");
                  searchInputRef.current?.focus();
                }}
              >
                ×
              </Button>
            )}
          </InputGroup>
          {searchResult.kind === "too_broad" && (
            <p className="graph-search-error" role="alert">
              {searchResult.message}
            </p>
          )}
          {searchActive && searchResult.kind === "matches" && (
            <p className="sr-only" role="status">
              {searchResult.matchesById.size === 0
                ? GRAPH_SEARCH_EMPTY
                : `${countTasks(searchResult.matchesById.size)} matched`}
            </p>
          )}
        </div>
      )}
      {mainLists.map((list) => (
        <List
          key={list.key}
          list={list}
          report={report}
          projects={projects}
          actions={actions}
          diagram={diagram}
          searchActive={searchActive}
          matchesByTask={matchesByTask}
        />
      ))}
      <Collapsible>
        <CollapsibleTrigger>
          <Icon name="chevronDown" />
          Graph details
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <section className="graph-section">
            <div className="graph-details-summary">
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
            </div>
          </section>
          {detailLists.map((list) => (
            <List
              key={list.key}
              list={list}
              report={report}
              projects={projects}
              actions={actions}
              diagram={diagram}
              searchActive={searchActive}
              matchesByTask={matchesByTask}
            />
          ))}
        </CollapsiblePanel>
      </Collapsible>
      <Collapsible>
        <CollapsibleTrigger>
          Tasks in diagram · {filteredVisible.length}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          {visibleEmpty !== undefined ? (
            <p
              className={
                visibleEmpty === GRAPH_SEARCH_EMPTY
                  ? "quiet graph-search-empty"
                  : "quiet"
              }
            >
              {visibleEmpty}
            </p>
          ) : (
            <MoreList
              key={searchActive ? "search" : "all"}
              items={filteredVisible}
              first={firstRows(searchActive)}
              name="Tasks in diagram"
              className="graph-shown"
            >
              {(id) => (
                <RelationRow
                  key={id}
                  id={id}
                  report={report}
                  projects={projects}
                  actions={actions}
                  diagram={diagram}
                  matches={matchesByTask(id)}
                />
              )}
            </MoreList>
          )}
        </CollapsiblePanel>
      </Collapsible>
    </aside>
  );
}
