import type { CSSProperties } from "react";
import { Icon, type IconName } from "../shell/icons.tsx";
import { MatchText } from "./match-text.tsx";
import type {
  SpotlightItem,
  SpotlightReason,
  SpotlightTask,
} from "./task-spotlight-model.ts";
import "./task-spotlight.css";

const REASONS: Record<
  SpotlightReason,
  { readonly icon: IconName; readonly label: string }
> = {
  due: { icon: "dates", label: "Due soonest" },
  energy: { icon: "energy", label: "Heaviest" },
  unblocks: { icon: "network", label: "Unblocks most" },
};

export function TaskSpotlight({
  items,
  onOpen,
}: {
  readonly items: readonly SpotlightItem[];
  readonly onOpen: (
    task: SpotlightTask,
    trigger: HTMLElement,
    event: Event,
  ) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section className="spotlight" aria-label="Top results">
      <h2 className="section-label">Look here first</h2>
      <ol className="spotlight-cards">
        {items.map(({ reason, task, energy, project, fact }) => {
          const { icon, label } = REASONS[reason];
          return (
            <li key={task.id}>
              <button
                type="button"
                className="spotlight-card"
                data-reason={reason}
                style={{ "--energy": energy } as CSSProperties}
                onClick={(event) =>
                  onOpen(task, event.currentTarget, event.nativeEvent)
                }
              >
                <span className="spotlight-reason">
                  <Icon name={icon} />
                  {label}
                  <span className="spotlight-open" aria-hidden="true">
                    <Icon name="open" />
                  </span>
                </span>
                <span className="spotlight-title">
                  <MatchText
                    text={task.title}
                    field="title"
                    matches={task.search_matches}
                  />
                </span>
                <span className="spotlight-fact">{fact}</span>
                <span className="spotlight-meta">
                  <span
                    className="spotlight-priority"
                    data-priority={task.priority}
                  >
                    {task.priority}
                  </span>
                  {project && <span>{project}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
