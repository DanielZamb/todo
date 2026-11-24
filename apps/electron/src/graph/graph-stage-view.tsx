import { Button } from "@ui-sdk/react/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { Icon } from "../shell/icons.tsx";
import { Diagram, EnergyMeter } from "./graph-diagram.tsx";
import { GraphIcon } from "./graph-icons.tsx";
import { chips, countTasks } from "./graph-presentation.ts";
import { Rail } from "./graph-rail.tsx";
import { canToggleWhole } from "./graph-stage-state.ts";
import type {
  GraphStageActions,
  GraphStageViewProps,
} from "./graph-stage-types.ts";
import "./graph-stage.css";
import "./graph-rail.css";

export type { GraphStageActions, GraphStageViewProps };

type Report = NonNullable<GraphStageViewProps["report"]>;

function Chips({ report }: { report: Report }) {
  return (
    <ul className="graph-chips" aria-label="At a glance">
      {chips(report).map((chip) => (
        <li
          key={chip.kind}
          data-tone={chip.tone}
          data-kind={chip.kind}
          data-count={chip.count}
          title={chip.title}
        >
          {chip.kind === "state" ? (
            chip.label === "Blocked" ? (
              <GraphIcon name="lock" />
            ) : (
              <Icon name={chip.label === "Ready" ? "check" : "circle"} />
            )
          ) : chip.kind === "waiting" ? (
            <GraphIcon name="hourglass" />
          ) : chip.kind === "unblocks" ? (
            <GraphIcon name="unlock" />
          ) : chip.kind === "shape" ? (
            <Icon name="network" />
          ) : (
            <EnergyMeter filled={chip.steps ?? 0} />
          )}
          {chip.count !== undefined && <strong>{chip.count}</strong>}
          {chip.label}
        </li>
      ))}
    </ul>
  );
}

/** Presentational Dependency graph stage: header chips, diagram canvas, and detail rail. */
export function GraphStageView(props: GraphStageViewProps) {
  const {
    report,
    state,
    rootTitle,
    compact,
    diagram,
    online,
    loadError,
    actions,
  } = props;
  const whole = report ? canToggleWhole(state, report) : false;
  return (
    <section
      className="graph-stage"
      data-testid="dependency-graph"
      data-compact={compact || undefined}
      data-diagram={diagram || undefined}
      aria-labelledby="graph-stage-title"
    >
      <header className="graph-head">
        <Button
          type="button"
          className="graph-close"
          aria-label="Close Dependencies"
          data-testid="dependency-graph-close"
          onClick={(event) => actions.close(event.nativeEvent)}
        >
          <Icon name="close" />
        </Button>
        <div className="graph-title">
          <p className="graph-eyebrow">Dependencies</p>
          <h2 id="graph-stage-title">{rootTitle}</h2>
        </div>
        {report && <Chips report={report} />}
        {compact && report && (
          <SegmentedControl
            className="graph-mode-switch"
            data-testid="dependency-graph-mode"
            aria-label="Dependency view"
            value={diagram ? "diagram" : "list"}
            onValueChange={(next, details) => {
              if (next === "list" || next === "diagram")
                actions.setDiagram(next === "diagram", details.event);
            }}
          >
            <SegmentedControlIndicator />
            <SegmentedControlItem
              value="list"
              data-testid="dependency-graph-list"
            >
              List
            </SegmentedControlItem>
            <SegmentedControlItem
              value="diagram"
              data-testid="dependency-graph-diagram"
            >
              Diagram
            </SegmentedControlItem>
          </SegmentedControl>
        )}
      </header>
      {!online && (
        <p className="graph-note" role="status">
          Offline. The last Dependencies are read-only.
        </p>
      )}
      {loadError && (
        <div className="graph-error" role="alert">
          <p>{loadError}</p>
          <Button
            type="button"
            data-testid="dependency-graph-retry"
            onClick={(event) => actions.retry(event.nativeEvent)}
          >
            Retry
          </Button>
        </div>
      )}
      {!report ? (
        <div className="graph-gone" role="status">
          <p>Task not found.</p>
          <p className="quiet">
            It may have been deleted, or moved out of this Profile.
          </p>
          <Button
            type="button"
            onClick={(event) => actions.close(event.nativeEvent)}
          >
            Back to Tasks
          </Button>
        </div>
      ) : (
        <div
          className="graph-body"
          data-compact={compact || undefined}
          data-diagram={diagram || undefined}
        >
          <div className="graph-area">
            {(!compact || diagram) && <Diagram {...props} />}
            <footer className="graph-foot">
              {whole && (
                <Button
                  type="button"
                  data-testid="dependency-graph-overview"
                  data-active={state.overview || undefined}
                  onClick={(event) => actions.toggleWhole(event.nativeEvent)}
                >
                  <Icon name="network" />
                  {state.overview
                    ? "Show nearby Tasks"
                    : `Show the whole graph · ${countTasks(report.nodes.length)}`}
                </Button>
              )}
              <small>
                {props.visible.length} of {countTasks(report.nodes.length)}{" "}
                shown
              </small>
            </footer>
          </div>
          {(!compact || !diagram) && <Rail {...props} report={report} />}
        </div>
      )}
    </section>
  );
}
