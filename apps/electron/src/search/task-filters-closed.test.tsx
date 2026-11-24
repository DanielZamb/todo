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

vi.mock("@ui-sdk/react/popover", () => ({
  Popover: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children?: ReactNode }) => (
    <button type="button">{children}</button>
  ),
  PopoverContent: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  PopoverClose: ({ children }: { children?: ReactNode }) => (
    <button type="button">{children}</button>
  ),
}));

const { TaskFilters } = await import("./task-filters.tsx");

it("does not build filter group predicates or form elements while closed", () => {
  formatCalls = 0;
  const projects = [
    { id: "p-1", name: "Work" },
  ] as unknown as ProfileSnapshot["catalog"]["projects"];
  const tags = [
    { id: "t-1", name: "urgent" },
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
  expect(html).not.toContain("<fieldset");
  expect(formatCalls).toBe(0);
});
