import type { QuickAddDraft } from "@todo/contract";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AddTask, QuickAddPreview } from "./add-task.tsx";
import { QuickAddLine } from "./quick-add-line.tsx";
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

it("renders inline Quick add bar without modal dialog or manual Parse button", () => {
  const common = {
    profile: "profile-1" as never,
    profileName: "Work",
    canWrite: true,
    pending: false,
    dismiss: () => {},
    open: true,
    onAdded: () => {},
    onAddedAndEdit: () => {},
    returnFocus: () => null,
    tags: ["bills"],
    projects: ["Home"],
  };
  const html = renderToStaticMarkup(
    <AddTask
      {...common}
      session={{ ...stubSession, parseQuickAdd: async () => ({}) as never }}
    />,
  );
  expect(html).toContain('<section class="quick-bar" aria-label="Quick add">');
  expect(html).not.toContain('role="dialog"');
  expect(html).not.toContain(">Parse</button>");
  expect(html).toContain('for="quick-title"');
  expect(html).toContain('id="quick-title"');
  expect(html).toContain('aria-label="Depends on"');
  expect(html).toContain('id="quick-discover"');
  expect(html).toContain("in Work");
  expect(html).toContain("Add and edit");
  expect(html).toContain("Add task");

  const closedHtml = renderToStaticMarkup(
    <AddTask {...common} open={false} session={stubSession} />,
  );
  expect(closedHtml).not.toContain('id="quick-title"');

  const lineHtml = renderToStaticMarkup(
    <QuickAddLine
      id="quick-line-test"
      value="Pay rent tomorrow p1 #bills"
      disabled={false}
      ignored={["priority"]}
      tags={["bills"]}
      projects={["Home"]}
      onChange={() => {}}
      onKeyDown={() => {}}
      submitDisabled={false}
      destination="in Work"
      onAddAndEdit={() => {}}
    />,
  );
  expect(lineHtml).toContain('data-kind="due"');
  expect(lineHtml).toContain('data-kind="priority" data-ignored="true"');
  expect(lineHtml).toContain('data-kind="tag"');
  expect(strip(lineHtml)).toContain("Add task");
});
