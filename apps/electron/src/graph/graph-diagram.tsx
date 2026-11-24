import type { DependencyGraph } from "@todo/client-core";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { CSSProperties } from "react";
import type { Task } from "../tasks/commands.ts";
import { CanvasNode, CanvasRoot, CanvasWorld } from "./graph-canvas-parts.tsx";
import { GraphIcon } from "./graph-icons.tsx";
import { node as box } from "./graph-layout.ts";
import { nodeName, nodeSignal } from "./graph-presentation.ts";
import type { GraphStageViewProps } from "./graph-stage-types.ts";

type Id = Task["id"];
type GraphNode = DependencyGraph["report"]["nodes"][number];

const meterSteps = [1, 2, 3, 4, 5] as const;

/** Five-bar vertical Energy meter rendered in graph chips, cards, and nodes. */
export function EnergyMeter({ filled }: { filled: number }) {
  return (
    <span className="graph-meter" aria-hidden="true">
      {meterSteps.map((step) => (
        <i key={step} data-on={step <= filled || undefined} />
      ))}
    </span>
  );
}

/** Pan/zoom Dependency diagram canvas with layered nodes, edges, and viewport buttons. */
export function Diagram({
  report,
  chain,
  layout,
  state,
  handle,
  actions,
}: Pick<
  GraphStageViewProps,
  "report" | "chain" | "layout" | "state" | "handle" | "actions"
>) {
  if (!report || !layout) return null;
  const onChain = new Set(chain);
  const links = new Set(
    chain.slice(1).map((id, index) => `${chain[index]}>${id}`),
  );
  const byId = new Map(report.nodes.map((entry) => [entry.task.id, entry]));
  return (
    <CanvasRoot
      className="graph-canvas"
      aria-label="Task Dependency diagram"
      layout={layout}
      focusId={state.root}
      controller={handle}
      onFocusChange={(id: string, event?: Event) =>
        actions.focusNode(id as Id, event)
      }
      onActivate={(id: string) => actions.activate(id as Id)}
      onContext={(id: string, event?: Event) =>
        actions.context(id as Id, event)
      }
      onViewportChange={(
        _value: unknown,
        details: { reason: string; event?: Event },
      ) => actions.viewportMoved(details.reason, details.event)}
    >
      <CanvasWorld
        className="graph-world"
        style={
          {
            "--graph-width": `${layout.width}px`,
            "--graph-height": `${layout.height}px`,
          } as CSSProperties
        }
      >
        <svg
          className="graph-edges"
          width={layout.width}
          height={layout.height}
          aria-hidden="true"
        >
          <defs>
            <marker
              id="graph-arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 10 5 0 10z" fill="var(--muted-foreground)" />
            </marker>
            <marker
              id="graph-arrow-path"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 10 5 0 10z" fill="var(--important)" />
            </marker>
          </defs>
          {layout.curves.map((entry) => {
            const onPath = links.has(`${entry.blocker}>${entry.dependent}`);
            return (
              <path
                key={`${entry.blocker}>${entry.dependent}`}
                d={entry.path}
                markerEnd={
                  onPath ? "url(#graph-arrow-path)" : "url(#graph-arrow)"
                }
                data-path={onPath || undefined}
              />
            );
          })}
        </svg>
        {layout.nodes.map((placed) => {
          const entry = byId.get(placed.id) as GraphNode;
          const signal = nodeSignal(entry);
          return (
            <CanvasNode
              key={placed.id}
              value={placed.id}
              className="graph-node"
              aria-label={nodeName(entry)}
              data-graph-node=""
              data-task-id={placed.id}
              data-state={signal}
              data-root={placed.id === state.root || undefined}
              data-selected={placed.id === state.selected || undefined}
              data-path={onChain.has(placed.id) || undefined}
              data-priority={entry.task.priority}
              style={
                {
                  "--graph-x": `${placed.x}px`,
                  "--graph-y": `${placed.y}px`,
                  "--graph-w": `${box.width}px`,
                  "--graph-h": `${box.height}px`,
                } as CSSProperties
              }
            >
              <span className="graph-priority" aria-hidden="true" />
              <span className="graph-node-title">{entry.task.title}</span>
              {entry.task.energy ? (
                <EnergyMeter filled={entry.task.energy} />
              ) : null}
            </CanvasNode>
          );
        })}
      </CanvasWorld>
      <fieldset className="graph-zoom" aria-label="Diagram controls">
        <Tooltip>
          <TooltipTrigger
            type="button"
            aria-label="Zoom in"
            onClick={(event) => actions.zoomIn(event.nativeEvent)}
          >
            <GraphIcon name="zoomIn" />
          </TooltipTrigger>
          <TooltipContent side="left">Zoom in</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            type="button"
            aria-label="Zoom out"
            onClick={(event) => actions.zoomOut(event.nativeEvent)}
          >
            <GraphIcon name="zoomOut" />
          </TooltipTrigger>
          <TooltipContent side="left">Zoom out</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            type="button"
            aria-label="Reset diagram"
            data-testid="dependency-graph-reset"
            onClick={(event) => actions.reset(event.nativeEvent)}
          >
            <GraphIcon name="reset" />
          </TooltipTrigger>
          <TooltipContent side="left">Reset diagram</TooltipContent>
        </Tooltip>
      </fieldset>
    </CanvasRoot>
  );
}
