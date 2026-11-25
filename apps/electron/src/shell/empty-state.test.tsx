import { expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  EmptyState,
  type EmptyViewKind,
  emptyViewCopy,
} from "./empty-state.tsx";

it("maps each planning and Inbox view to exact STATES.md empty copy and CTA", () => {
  const expected: Record<
    EmptyViewKind,
    readonly [string, string, "quick-add" | "open-today" | "open-inbox"]
  > = {
    inbox: ["Your Inbox is clear", "Quick add", "quick-add"],
    today: ["Nothing planned for today", "Quick add", "quick-add"],
    overdue: ["No overdue tasks", "Open Today", "open-today"],
    scheduled: ["Nothing scheduled", "Open Inbox", "open-inbox"],
    all: ["No tasks in this view", "Quick add", "quick-add"],
  };

  for (const [view, [title, ctaLabel, ctaAction]] of Object.entries(expected)) {
    const copy = emptyViewCopy(view as EmptyViewKind, false);
    expect(copy).toEqual({ title, ctaLabel, ctaAction });
    const wideHtml = renderToStaticMarkup(
      <EmptyState
        title={copy.title}
        ctaLabel={copy.ctaLabel}
        onAction={() => {}}
      />,
    );
    expect(wideHtml).toContain('class="empty-art"');
    expect(wideHtml).toContain(title);
    expect(wideHtml).toContain(`>${ctaLabel}</button>`);

    const compactHtml = renderToStaticMarkup(
      <EmptyState
        title={copy.title}
        ctaLabel={copy.ctaLabel}
        compact
        onAction={() => {}}
      />,
    );
    expect(compactHtml).not.toContain('class="empty-art"');
    expect(compactHtml).toContain('data-compact=""');
  }

  expect(emptyViewCopy("overdue", true)).toEqual({
    title: "No tasks in this view",
    ctaLabel: "Quick add",
    ctaAction: "quick-add",
  });
});
