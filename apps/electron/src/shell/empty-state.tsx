import { Button } from "@ui-sdk/react/button";
import { EmptyArt } from "./art.tsx";
import "./empty-state.css";

export type EmptyViewKind = "all" | "today" | "overdue" | "scheduled" | "inbox";
export type EmptyCtaAction = "quick-add" | "open-today" | "open-inbox";

export function emptyViewCopy(
  view: EmptyViewKind,
  hasProject: boolean,
): {
  readonly title: string;
  readonly ctaLabel: string;
  readonly ctaAction: EmptyCtaAction;
} {
  if (!hasProject) {
    switch (view) {
      case "inbox":
        return {
          title: "Your Inbox is clear",
          ctaLabel: "Quick add",
          ctaAction: "quick-add",
        };
      case "today":
        return {
          title: "Nothing planned for today",
          ctaLabel: "Quick add",
          ctaAction: "quick-add",
        };
      case "overdue":
        return {
          title: "No overdue tasks",
          ctaLabel: "Open Today",
          ctaAction: "open-today",
        };
      case "scheduled":
        return {
          title: "Nothing scheduled",
          ctaLabel: "Open Inbox",
          ctaAction: "open-inbox",
        };
      case "all":
        break;
    }
  }
  return {
    title: "No tasks in this view",
    ctaLabel: "Quick add",
    ctaAction: "quick-add",
  };
}

export function EmptyState({
  title,
  ctaLabel,
  ctaVariant = "solid",
  compact = false,
  onAction,
}: {
  readonly title: string;
  readonly ctaLabel?: string | undefined;
  readonly ctaVariant?: "solid" | "outline";
  readonly compact?: boolean;
  readonly onAction?: ((event: Event) => void) | undefined;
}) {
  return (
    <section
      className="empty-state"
      aria-label={title}
      data-compact={compact ? "" : undefined}
    >
      {!compact && <EmptyArt className="empty-art" />}
      <h2 className="empty-state-title">{title}</h2>
      {ctaLabel && onAction && (
        <Button
          type="button"
          className="empty-state-cta"
          data-variant={ctaVariant}
          onClick={(event) => onAction(event.nativeEvent)}
        >
          {ctaLabel}
        </Button>
      )}
    </section>
  );
}
