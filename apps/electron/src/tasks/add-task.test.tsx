import type { QuickAddDraft } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AddTask, QuickAddPreview } from "./add-task.tsx";
import type { TaskEditorHost } from "./task-editor.tsx";

const strip = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stubSession = {
  submitTaskIntent: () => undefined,
} as unknown as Omit<TaskEditorHost["session"], "parseQuickAdd">;

it("renders QuickAddPreview title and removable token chips", () => {
  const draft: QuickAddDraft = {
    title: "Pay rent" as QuickAddDraft["title"],
    priority: "P1" as QuickAddDraft["priority"],
    project: "Home" as NonNullable<QuickAddDraft["project"]>,
    tags: ["bills"] as unknown as QuickAddDraft["tags"],
    due_at: { kind: "date", date: "2026-12-01" } as QuickAddDraft["due_at"],
    scheduled_at: null,
  };
  const html = renderToStaticMarkup(
    <QuickAddPreview draft={draft} onRemove={() => {}} />,
  );
  expect(html).toContain('aria-label="Parsed task preview"');
  expect(html).toContain(">Pay rent</p>");
  expect(html).toContain("Priority: P1");
  expect(html).toContain("Project: Home");
  expect(html).toContain("Tag: #bills");
  expect(html).toContain("Due: December 1");
  expect(html).toContain('aria-label="Remove Priority P1"');
  expect(html).toContain('aria-label="Remove Tag #bills"');

  const disabledHtml = renderToStaticMarkup(
    <QuickAddPreview draft={draft} disabled onRemove={() => {}} />,
  );
  expect(disabledHtml).toContain("disabled");

  const plainHtml = renderToStaticMarkup(
    <QuickAddPreview
      draft={{
        title: "Plain" as QuickAddDraft["title"],
        priority: "P3" as QuickAddDraft["priority"],
        project: null,
        tags: [] as unknown as QuickAddDraft["tags"],
        due_at: null,
        scheduled_at: null,
      }}
    />,
  );
  expect(plainHtml).not.toContain('class="quick-add-chips"');
});

it("keeps footer actions limited to Cancel and Add task while showing Parse when supported", () => {
  const common = {
    profile: "profile-1" as never,
    profileName: "Work",
    canWrite: true,
    pending: false,
    dismiss: () => {},
    open: true,
    onAdded: () => {},
    returnFocus: () => null,
  };
  const withParser = renderToStaticMarkup(
    <AddTask
      {...common}
      session={{ ...stubSession, parseQuickAdd: async () => ({}) as never }}
    />,
  );
  expect(withParser).toContain("Add task");
  expect(withParser).toContain(
    "Supports p1-p4, #tag, @project, due:, scheduled:",
  );
  expect(withParser).toContain(">Parse</button>");
  const footer = withParser.slice(withParser.indexOf("<footer>"));
  const footerButtons = [
    ...footer.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g),
  ].map(([, markup]) => strip(markup));
  expect(footerButtons).toEqual(["Cancel", "Add task"]);

  const withoutParser = renderToStaticMarkup(
    <AddTask {...common} session={stubSession} />,
  );
  expect(withoutParser).not.toContain(">Parse</button>");
});
