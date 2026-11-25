import { expect, it } from "@effect/vitest";
import type { ProfileSnapshot } from "@todo/client-core";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

let formatCalls = 0;

vi.mock("@todo/client-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@todo/client-core")>();
  return {
    ...actual,
    formatTaskPredicate: (
      ...args: Parameters<typeof actual.formatTaskPredicate>
    ) => {
      formatCalls += 1;
      return actual.formatTaskPredicate(...args);
    },
  };
});

vi.mock("@ui-sdk/react/dialog", () => ({
  Dialog: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogTrigger: ({ children }: { children?: ReactNode }) => (
    <button type="button">{children}</button>
  ),
  DialogBackdrop: () => <div />,
  DialogContent: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children?: ReactNode }) => (
    <p>{children}</p>
  ),
  DialogClose: ({ children }: { children?: ReactNode }) => (
    <button type="button">{children}</button>
  ),
}));

const { TaskFilters, sameTaskFilterProps } = await import("./task-filters.tsx");

it("memoizes TaskFilters and omits modal form/command/predicates while closed", () => {
  const memoFilter = TaskFilters as unknown as {
    readonly $$typeof?: symbol;
    readonly compare?: typeof sameTaskFilterProps;
  };
  expect(memoFilter.$$typeof).toBe(Symbol.for("react.memo"));
  expect(memoFilter.compare).toBe(sameTaskFilterProps);

  formatCalls = 0;
  const projects = [
    { id: "p-1", name: "Work", open_task_count: 2 },
  ] as unknown as ProfileSnapshot["catalog"]["projects"];
  const tags = [
    { id: "t-1", name: "urgent", open_task_count: 1 },
  ] as unknown as ProfileSnapshot["catalog"]["tags"];

  const html = renderToStaticMarkup(
    <TaskFilters
      chips={[]}
      projects={projects}
      tags={tags}
      compact={false}
      apply={() => undefined}
    />,
  );
  expect(html).toContain("Filters");
  expect(html).not.toContain("<form");
  expect(html).not.toContain('data-slot="command"');
  expect(formatCalls).toBe(0);
});
