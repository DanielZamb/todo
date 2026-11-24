import { expect, it } from "@effect/vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { Task, TaskDraft } from "./commands.ts";
import { TaskProjectPicker } from "./task-project-picker.tsx";
import { TaskTagsPicker } from "./task-tags-picker.tsx";

let mounting = false;
let currentStates: unknown[] = [];
let stateIdx = 0;
let rerenderCurrent: (() => void) | undefined;

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  const realHooks = { state: actual.useState };
  return {
    ...actual,
    useState<S>(initial: S | (() => S)) {
      if (!mounting) return realHooks.state(initial);
      const idx = stateIdx++;
      if (!(idx in currentStates)) {
        currentStates[idx] =
          typeof initial === "function" ? (initial as () => S)() : initial;
      }
      const setState = (next: S | ((prev: S) => S)) => {
        const value =
          typeof next === "function"
            ? (next as (prev: S) => S)(currentStates[idx] as S)
            : next;
        if (!Object.is(value, currentStates[idx])) {
          currentStates[idx] = value;
          rerenderCurrent?.();
        }
      };
      return [currentStates[idx] as S, setState] as const;
    },
  };
});

type Props = Record<string, unknown> & {
  children?: ReactNode;
  onValueChange?: (value: unknown, details?: unknown) => void;
  onCreate?: (query: string) => void;
};

function renderPicker(
  fn: (props: never) => ReactElement | null,
  initialProps: Record<string, unknown>,
) {
  currentStates = [];
  let tree: ReactElement | null = null;
  let latest = initialProps;
  const run = () => {
    mounting = true;
    stateIdx = 0;
    try {
      tree = fn(latest as never);
    } finally {
      mounting = false;
    }
  };
  rerenderCurrent = run;
  run();

  const findAll = (pred: (el: ReactElement<Props>) => boolean) => {
    const hits: Array<ReactElement<Props>> = [];
    const visit = (node: ReactNode) => {
      if (!node || typeof node === "boolean") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (isValidElement<Props>(node)) {
        if (pred(node)) hits.push(node);
        visit(node.props.children);
      }
    };
    visit(tree);
    return hits;
  };
  const findOne = (pred: (el: ReactElement<Props>) => boolean) => {
    const hits = findAll(pred);
    if (hits.length === 0)
      throw new Error("No matching element in picker tree");
    return hits[0];
  };
  return {
    findAll,
    findOne,
    rerender(next: Record<string, unknown>) {
      latest = next;
      run();
    },
  };
}

const projectA = "proj-a" as NonNullable<Task["project_id"]>;
const projectB = "proj-b" as NonNullable<Task["project_id"]>;
const projects = [
  { id: projectA, name: "Launch" },
  { id: projectB, name: "Docs" },
] as never;

const tagA = "tag-a" as Task["tags"][number];
const tagB = "tag-b" as Task["tags"][number];
const tagC = "tag-c" as Task["tags"][number];
const catalogTags = [
  { id: tagA, name: "urgent" },
  { id: tagB, name: "design" },
  { id: tagC, name: "unassigned-later" },
] as never;

it("renders borderless TaskProjectPicker at rest and dedupes existing project names case-insensitively", () => {
  const edits: Array<{ key: keyof TaskDraft; value: unknown }> = [];
  const onEdit = (<Key extends keyof TaskDraft>(
    key: Key,
    value: TaskDraft[Key],
  ) => {
    edits.push({ key, value });
  }) as Parameters<typeof TaskProjectPicker>[0]["onEdit"];

  const ssr = renderToStaticMarkup(
    <TaskProjectPicker
      value={null}
      projects={projects}
      locked={false}
      onEdit={onEdit}
    />,
  );
  expect(ssr).toContain('class="task-picker-trigger"');
  expect(ssr).toContain("No Project");
  expect(ssr).not.toContain("<select");

  const tree = renderPicker(TaskProjectPicker, {
    value: projectA,
    projects,
    locked: false,
    onEdit,
  });

  // Select existing project & No Project
  const combobox = tree.findOne(
    (el) => typeof el.props.onValueChange === "function",
  );
  combobox.props.onValueChange?.(projectB, { event: new Event("click") });
  expect(edits.at(-1)).toEqual({ key: "project_id", value: projectB });

  combobox.props.onValueChange?.("__no_project__", {
    event: new Event("click"),
  });
  expect(edits.at(-1)).toEqual({ key: "project_id", value: null });

  // Case-insensitive existing project dedupe MUST select existing id (not project_name)
  const create = tree.findOne((el) => typeof el.props.onCreate === "function");
  create.props.onCreate?.("  launch  ");
  expect(edits.at(-1)).toEqual({ key: "project_id", value: projectA });

  // Distinct new project sets project_name trimmed
  create.props.onCreate?.("  Q4 Launch  ");
  expect(edits.at(-1)).toEqual({ key: "project_name", value: "Q4 Launch" });

  // Blank & oversized validation errors
  create.props.onCreate?.("   ");
  expect(tree.findOne((el) => el.props.role === "alert").props.children).toBe(
    "Enter a project name.",
  );

  // Locked blocks updates & disables trigger
  const editCountBeforeLock = edits.length;
  tree.rerender({
    value: projectA,
    projects,
    locked: true,
    onEdit,
  });
  expect(
    tree.findOne((el) => el.props["aria-label"] === "Project").props.disabled,
  ).toBe(true);
  tree
    .findOne((el) => typeof el.props.onValueChange === "function")
    .props.onValueChange?.(projectB, { event: new Event("click") });
  expect(edits.length).toBe(editCountBeforeLock);
});

it("renders only assigned/pending tag chips at rest (never dumping profile tags), supports multi-select, comma creation, 100-tag guard, and locked", () => {
  const edits: Array<{ key: keyof TaskDraft; value: unknown }> = [];
  const onEdit = (<Key extends keyof TaskDraft>(
    key: Key,
    value: TaskDraft[Key],
  ) => {
    edits.push({ key, value });
  }) as Parameters<typeof TaskTagsPicker>[0]["onEdit"];

  const ssr = renderToStaticMarkup(
    <TaskTagsPicker
      value={[tagA]}
      tagNames={["local-pending"]}
      catalogTags={catalogTags}
      locked={false}
      onEdit={onEdit}
    />,
  );
  expect(ssr).toContain("urgent");
  expect(ssr).toContain("local-pending");
  expect(ssr).toContain('placeholder="Add Tag"');
  expect(ssr).not.toContain("design");
  expect(ssr).not.toContain("unassigned-later");

  const tree = renderPicker(TaskTagsPicker, {
    value: [tagA],
    tagNames: ["local-pending"],
    catalogTags,
    locked: false,
    onEdit,
  });

  // Remove existing tag & pending tag via token update
  const combobox = tree.findOne(
    (el) => typeof el.props.onValueChange === "function",
  );
  combobox.props.onValueChange?.([`id:${tagA}`, `id:${tagB}`], {
    event: new Event("click"),
  });
  expect(edits).toContainEqual({ key: "tags", value: [tagA, tagB] });
  expect(edits).toContainEqual({ key: "tag_names", value: [] });

  // Comma-separated creation matches existing catalog case-insensitively and appends new names
  const create = tree.findOne((el) => typeof el.props.onCreate === "function");
  create.props.onCreate?.("ops, DESIGN, infra");
  expect(edits).toContainEqual({ key: "tags", value: [tagA, tagB] });
  expect(edits.at(-1)).toEqual({
    key: "tag_names",
    value: ["local-pending", "ops", "infra"],
  });

  // 100-tag guard
  tree.rerender({
    value: Array.from(
      { length: 100 },
      (_, i) => `t-${i}` as Task["tags"][number],
    ),
    tagNames: [],
    catalogTags,
    locked: false,
    onEdit,
  });
  tree
    .findOne((el) => typeof el.props.onCreate === "function")
    .props.onCreate?.("overflow");
  expect(
    tree.findOne((el) => el.props.role === "alert").props.children,
  ).toBeTruthy();

  // Locked blocks edits and disables input/trigger
  const beforeLock = edits.length;
  tree.rerender({
    value: [tagA],
    tagNames: [],
    catalogTags,
    locked: true,
    onEdit,
  });
  expect(
    tree.findOne((el) => el.props["aria-label"] === "Add tag").props.disabled,
  ).toBe(true);
  expect(
    tree.findOne((el) => el.props["aria-label"] === "Show tags").props.disabled,
  ).toBe(true);
  tree
    .findOne((el) => typeof el.props.onValueChange === "function")
    .props.onValueChange?.([`id:${tagA}`, `id:${tagB}`], {
      event: new Event("click"),
    });
  expect(edits.length).toBe(beforeLock);
});
