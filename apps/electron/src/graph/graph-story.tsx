import type { DependencyGraph } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { Icon } from "../shell/icons.tsx";
import { GraphIcon } from "./graph-icons.tsx";
import { graphFlowStory } from "./graph-presentation.ts";

export function GraphFlowStoryCard({
  report,
  copied,
  onCopyMermaid,
}: {
  readonly report: DependencyGraph["report"];
  readonly copied: boolean;
  readonly onCopyMermaid: () => void;
}) {
  const story = graphFlowStory(report);
  if (!story) return null;

  return (
    <section
      className="graph-story"
      data-testid="dependency-graph-story"
      aria-label="Dependency flow"
    >
      <div className="graph-story-head">
        <p className="graph-eyebrow">Dependency flow</p>
        <Button
          type="button"
          data-variant="outline"
          className="graph-copy-mermaid"
          data-testid="dependency-graph-copy-mermaid"
          data-copied={copied || undefined}
          onClick={onCopyMermaid}
        >
          <Icon name={copied ? "check" : "copy"} />
          {copied ? "Copied Mermaid" : "Copy as Mermaid"}
        </Button>
      </div>
      <div
        className="graph-flow-track"
        data-testid="dependency-graph-flow-track"
      >
        <div
          className="graph-flow-step"
          data-stage="upstream"
          data-tone={story.openBlockers > 0 ? "blocked" : "quiet"}
        >
          <span className="graph-flow-step-label">
            <GraphIcon name="hourglass" />
            Blockers
          </span>
          <strong className="graph-flow-step-value">
            {story.blockersLabel}
          </strong>
        </div>
        <span className="graph-flow-arrow" aria-hidden="true">
          →
        </span>
        <div
          className="graph-flow-step"
          data-stage="current"
          data-tone={story.stateTone}
        >
          <span className="graph-flow-step-label">This Task</span>
          <strong className="graph-flow-step-value">{story.stateLabel}</strong>
        </div>
        <span className="graph-flow-arrow" aria-hidden="true">
          →
        </span>
        <div
          className="graph-flow-step"
          data-stage="downstream"
          data-tone={story.unlocksCount > 0 ? "unlocks" : "quiet"}
        >
          <span className="graph-flow-step-label">
            <GraphIcon name="unlock" />
            Unlocks
          </span>
          <strong className="graph-flow-step-value">
            {story.unlocksLabel}
          </strong>
        </div>
      </div>
      <p
        className="graph-story-narrative"
        data-testid="dependency-graph-narrative"
      >
        {story.narrative}
      </p>
    </section>
  );
}
