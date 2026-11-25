import { expect, it } from "@effect/vitest";
import type { Task as ContractTask } from "@todo/contract";
import { interactionBudgets } from "@todo/profiler";
import {
  type ComponentType,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  createSeries,
  editTask,
  editTaskDates,
  type SeriesRecurrence,
  type Task,
  type TaskCall,
  type TaskDraft,
} from "./commands.ts";
import { resolutionCall } from "./conflict-guard.ts";
import { valuesOf } from "./conflict-merge.ts";
import { route } from "./task-call-route.ts";
import { TaskDatePicker } from "./task-date-picker.tsx";
import { TaskDetails } from "./task-details.tsx";
import { TaskDetailsValue } from "./task-details-values.tsx";
import { TaskDateField } from "./task-editor-dates.tsx";
import {
  addCalendarDays,
  applyDatePreset,
  dateInputValue,
  dateTimeFromInputs,
  hasDirtyDates,
  sameTaskTime,
  timeInputValue,
} from "./task-editor-dates-state.ts";
import { TaskExtraMetadata } from "./task-editor-extra-meta.tsx";
import {
  draftProtectionInteraction,
  editCategoryForKey,
  extendedEditInteraction,
  saveDatesInteraction,
} from "./task-editor-field-interactions.ts";
import { EditorFooter } from "./task-editor-footer.tsx";
import {
  EstimateField,
  ExternalIdField,
  ProjectField,
  SourceField,
  TagsField,
} from "./task-editor-metadata.tsx";
import {
  isValidTaskSource,
  mergePendingTagNames,
  normalizeExternalId,
  normalizeNewProjectName,
  normalizeNewTagNames,
  parseEstimateMinutes,
  sameTagIds,
  toggleTagSelection,
} from "./task-editor-metadata-state.ts";
import {
  type EditorAction,
  editorDirty,
  editorReducer,
  fieldsDirty,
  hasNonDateFieldChanges,
  initialEditorState,
} from "./task-editor-state.ts";
import { fixtureTask } from "./task-fixture.ts";
import { TaskProjectPicker } from "./task-project-picker.tsx";
import { TaskTagsPicker } from "./task-tags-picker.tsx";

type ComponentHookInstance = {
  states: unknown[];
  refs: Array<{ current: unknown }>;
  callbacks: Array<{ fn: unknown; deps: readonly unknown[] | undefined }>;
  effects: Array<{
    deps: readonly unknown[] | undefined;
    cleanup: (() => void) | undefined;
  }>;
  layoutEffects: Array<{
    deps: readonly unknown[] | undefined;
    cleanup: (() => void) | undefined;
  }>;
  stores: Array<{
    unsubscribe: (() => void) | undefined;
    subscribedTo: unknown;
  }>;
};

type ActiveHarness = {
  instance: ComponentHookInstance;
  stateIdx: number;
  refIdx: number;
  callbackIdx: number;
  effectIdx: number;
  layoutIdx: number;
  storeIdx: number;
  rerender: () => void;
};

let activeHarness: ActiveHarness | null = null;
let nextIdCounter = 0;

function sameDeps(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next) return false;
  if (prev.length !== next.length) return false;
  return prev.every((item, idx) => Object.is(item, next[idx]));
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const delegate = {
    id: actual.useId,
    state: actual.useState,
    reducer: actual.useReducer,
    ref: actual.useRef,
    callback: actual.useCallback,
    effect: actual.useEffect,
    layout: actual.useLayoutEffect,
    syncStore: actual.useSyncExternalStore,
  };
  return {
    ...actual,
    useId: () => {
      if (!activeHarness) return delegate.id();
      return `:test-id-${++nextIdCounter}:`;
    },
    useState: (initial: unknown) => {
      if (!activeHarness) return delegate.state(initial);
      const h = activeHarness;
      const idx = h.stateIdx++;
      if (!(idx in h.instance.states)) {
        h.instance.states[idx] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      }
      const setState = (updater: unknown) => {
        const prev = h.instance.states[idx];
        const next =
          typeof updater === "function"
            ? (updater as (v: unknown) => unknown)(prev)
            : updater;
        if (!Object.is(prev, next)) {
          h.instance.states[idx] = next;
          h.rerender();
        }
      };
      return [h.instance.states[idx], setState];
    },
    useReducer: (
      reducer: (state: unknown, action: unknown) => unknown,
      initialArg: unknown,
      init?: (arg: unknown) => unknown,
    ) => {
      if (!activeHarness)
        return delegate.reducer(
          reducer as never,
          initialArg as never,
          init as never,
        );
      const h = activeHarness;
      const idx = h.stateIdx++;
      if (!(idx in h.instance.states)) {
        h.instance.states[idx] = init ? init(initialArg) : initialArg;
      }
      const dispatch = (action: unknown) => {
        const prev = h.instance.states[idx];
        const next = reducer(prev, action);
        if (!Object.is(prev, next)) {
          h.instance.states[idx] = next;
          h.rerender();
        }
      };
      return [h.instance.states[idx], dispatch];
    },
    useRef: (initial: unknown) => {
      if (!activeHarness) return delegate.ref(initial);
      const h = activeHarness;
      const idx = h.refIdx++;
      h.instance.refs[idx] ??= { current: initial };
      return h.instance.refs[idx];
    },
    useCallback: (fn: unknown, deps?: readonly unknown[]) => {
      if (!activeHarness) return delegate.callback(fn as never, deps ?? []);
      const h = activeHarness;
      const idx = h.callbackIdx++;
      const existing = h.instance.callbacks[idx];
      if (existing && sameDeps(existing.deps, deps)) {
        return existing.fn;
      }
      h.instance.callbacks[idx] = { fn, deps };
      return fn;
    },
    useEffect: (
      effect: () => undefined | (() => void),
      deps?: readonly unknown[],
    ) => {
      if (!activeHarness) return delegate.effect(effect, deps);
      const h = activeHarness;
      const idx = h.effectIdx++;
      const prev = h.instance.effects[idx];
      if (!prev || !sameDeps(prev.deps, deps)) {
        prev?.cleanup?.();
        const cleanup = effect();
        h.instance.effects[idx] = {
          deps,
          cleanup: typeof cleanup === "function" ? cleanup : undefined,
        };
      }
    },
    useLayoutEffect: (
      effect: () => undefined | (() => void),
      deps?: readonly unknown[],
    ) => {
      if (!activeHarness) return delegate.layout(effect, deps);
      const h = activeHarness;
      const idx = h.layoutIdx++;
      const prev = h.instance.layoutEffects[idx];
      if (!prev || !sameDeps(prev.deps, deps)) {
        prev?.cleanup?.();
        const cleanup = effect();
        h.instance.layoutEffects[idx] = {
          deps,
          cleanup: typeof cleanup === "function" ? cleanup : undefined,
        };
      }
    },
    useSyncExternalStore: (
      subscribe: (listener: () => void) => () => void,
      getSnapshot: () => unknown,
    ) => {
      if (!activeHarness)
        return delegate.syncStore(subscribe, getSnapshot, getSnapshot);
      const h = activeHarness;
      const idx = h.storeIdx++;
      const existing = h.instance.stores[idx];
      if (!existing || existing.subscribedTo !== subscribe) {
        existing?.unsubscribe?.();
        const unsubscribe = subscribe(() => h.rerender());
        h.instance.stores[idx] = { unsubscribe, subscribedTo: subscribe };
      }
      return getSnapshot();
    },
  };
});

vi.mock("@ui-sdk/react/shortcuts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@ui-sdk/react/shortcuts")>();
  const registerShortcut = actual.useShortcut;
  return {
    ...actual,
    useShortcut: (...args: Parameters<typeof actual.useShortcut>) => {
      if (!activeHarness) return registerShortcut(...args);
    },
  };
});

const { TaskEditor } = await import("./task-editor.tsx");
const { settingsReachabilityInteraction } = await import(
  "../settings/settings-interactions.ts"
);

type RecordedInteraction = {
  readonly category: {
    readonly inventory_id: string;
    readonly subtype: string;
  };
  readonly committed: Array<{ readonly outcome?: string }>;
  readonly ended: string[];
};

function createTestProfiler(): {
  readonly profiler: ShellProfiler;
  readonly started: RecordedInteraction[];
} {
  const started: RecordedInteraction[] = [];
  const profiler = {
    startInteraction(category: {
      readonly inventory_id: string;
      readonly subtype: string;
    }) {
      const entry: RecordedInteraction = { category, committed: [], ended: [] };
      started.push(entry);
      return {
        request: () => ({
          trace: {
            trace_id: "trace-1" as never,
            action_id: "action-1" as never,
            request_id: "req-1" as never,
          },
        }),
        startSpan: () => () => {},
        modelPublished: () => {},
        resultCommitted: (res: { readonly outcome?: string }) =>
          entry.committed.push(res),
        end: (reason: string) => entry.ended.push(reason),
      };
    },
    observeSpan: () => {},
    observeRequest: () => {},
  } as unknown as ShellProfiler;
  return { profiler, started };
}

type MountedProps = Record<string, unknown> & {
  readonly onClick?: (...args: unknown[]) => unknown;
  readonly onChange?: (...args: unknown[]) => unknown;
  readonly onPressedChange?: (...args: unknown[]) => unknown;
  readonly onOpenChange?: (...args: unknown[]) => unknown;
  readonly onSubmit?: (...args: unknown[]) => unknown;
  readonly children?: ReactNode;
};

function mountTree<Props extends Record<string, unknown>>(
  Component: ComponentType<Props>,
  initialProps: Props,
  expandTypes: ReadonlySet<unknown>,
) {
  const instances = new Map<string, ComponentHookInstance>();
  let currentProps = initialProps;
  let tree: ReactNode = null;

  function renderNode(node: ReactNode, path: string): ReactNode {
    if (node === null || node === undefined || typeof node === "boolean")
      return node;
    if (Array.isArray(node)) {
      return node.map((child, idx) => renderNode(child, `${path}[${idx}]`));
    }
    if (!isValidElement(node)) return node;
    const element = node as ReactElement<MountedProps>;
    const renderFn =
      typeof element.type === "function"
        ? (element.type as (p: Record<string, unknown>) => ReactNode)
        : element.type !== null &&
            typeof element.type === "object" &&
            "type" in element.type &&
            typeof (element.type as { type?: unknown }).type === "function"
          ? (
              element.type as {
                type: (p: Record<string, unknown>) => ReactNode;
              }
            ).type
          : undefined;
    if (renderFn && expandTypes.has(element.type)) {
      const key =
        element.key !== null ? `${path}#${String(element.key)}` : path;
      let inst = instances.get(key);
      if (!inst) {
        inst = {
          states: [],
          refs: [],
          callbacks: [],
          effects: [],
          layoutEffects: [],
          stores: [],
        };
        instances.set(key, inst);
      }
      let out: ReactNode;
      const prevHarness = activeHarness;
      activeHarness = {
        instance: inst,
        stateIdx: 0,
        refIdx: 0,
        callbackIdx: 0,
        effectIdx: 0,
        layoutIdx: 0,
        storeIdx: 0,
        rerender: () => {
          render(currentProps);
        },
      };
      try {
        out = renderFn(element.props);
      } finally {
        activeHarness = prevHarness;
      }
      return renderNode(out, key);
    }
    if ("children" in element.props && element.props.children !== undefined) {
      const rawChildren = element.props.children as ReactNode;
      if (Array.isArray(rawChildren)) {
        const renderedChildren = rawChildren.map((child, index) =>
          renderNode(child, `${path}.c${index}`),
        );
        return {
          ...element,
          props: { ...element.props, children: renderedChildren },
        };
      }
      if (isValidElement(rawChildren)) {
        return {
          ...element,
          props: {
            ...element.props,
            children: renderNode(rawChildren, `${path}.c0`),
          },
        };
      }
    }
    return element;
  }

  let rendering = false;
  let dirty = false;

  function render(nextProps = currentProps): ReactNode {
    currentProps = nextProps;
    if (rendering) {
      dirty = true;
      return tree;
    }
    rendering = true;
    let inst = instances.get("root");
    if (!inst) {
      inst = {
        states: [],
        refs: [],
        callbacks: [],
        effects: [],
        layoutEffects: [],
        stores: [],
      };
      instances.set("root", inst);
    }
    const prevHarness = activeHarness;
    try {
      do {
        dirty = false;
        activeHarness = {
          instance: inst,
          stateIdx: 0,
          refIdx: 0,
          callbackIdx: 0,
          effectIdx: 0,
          layoutIdx: 0,
          storeIdx: 0,
          rerender: () => {
            dirty = true;
            if (!rendering) render(currentProps);
          },
        };
        const rootOut = (Component as (p: Props) => ReactNode)(currentProps);
        tree = renderNode(rootOut, "root");
      } while (dirty);
    } finally {
      activeHarness = prevHarness;
      rendering = false;
    }
    return tree;
  }

  function findAll(
    predicate: (el: ReactElement<MountedProps>) => boolean,
  ): Array<ReactElement<MountedProps>> {
    const found: Array<ReactElement<MountedProps>> = [];
    const visit = (node: ReactNode) => {
      if (!node || typeof node === "boolean") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (!isValidElement(node)) return;
      const el = node as ReactElement<MountedProps>;
      if (predicate(el)) found.push(el);
      if (el.props.children !== undefined)
        visit(el.props.children as ReactNode);
    };
    visit(tree);
    return found;
  }

  function unmount() {
    for (const inst of instances.values()) {
      for (const eff of inst.effects) eff.cleanup?.();
      for (const eff of inst.layoutEffects) eff.cleanup?.();
      for (const store of inst.stores) store.unsubscribe?.();
    }
  }

  render(initialProps);
  return {
    getTree: () => tree,
    rerender: render,
    findOne(predicate: (el: ReactElement<MountedProps>) => boolean) {
      const matches = findAll(predicate);
      if (matches.length === 0) {
        throw new Error(
          "Expected at least one matching element in mounted tree",
        );
      }
      return matches[0];
    },
    findAll,
    unmount,
  };
}

const projectA = "proj-a" as NonNullable<Task["project_id"]>;
const projectB = "proj-b" as NonNullable<Task["project_id"]>;
const tagA = "tag-a" as Task["tags"][number];
const tagB = "tag-b" as Task["tags"][number];
const catalog = {
  profile: { name: "Work" },
  projects: [
    { id: projectA, name: "Launch" },
    { id: projectB, name: "Docs" },
  ],
  tags: [
    { id: tagA, name: "urgent" },
    { id: tagB, name: "design" },
  ],
} as never;

const baseTask = fixtureTask({
  version: 1 as Task["version"],
  project_id: projectA,
  tags: [tagA],
  due_at: null,
  scheduled_at: null,
  estimate_min: 30,
  source: "manual",
  external_id: null,
});

const relations = { state: "free", dependsOn: [], blocks: [] } as const;

it("registers interactionBudgets for all 17 P2 7d7f9907 claimed subtypes (I09, I10, I12, I28)", () => {
  const claimed = [
    ...Object.values(extendedEditInteraction),
    ...Object.values(draftProtectionInteraction),
    saveDatesInteraction,
    ...Object.values(settingsReachabilityInteraction),
  ];
  expect(claimed).toHaveLength(17);
  for (const category of claimed) {
    const row = interactionBudgets.find(
      (budget) =>
        budget.inventory_id === category.inventory_id &&
        budget.subtype === category.subtype,
    );
    expect(
      row,
      `Missing interactionBudget for ${category.inventory_id}:${category.subtype}`,
    ).toBeDefined();
    expect(row?.median_ms).toBeGreaterThan(0);
    expect(row?.p99_ms).toBeGreaterThan(0);
  }

  expect(extendedEditInteraction).toEqual({
    project: { inventory_id: "I09", subtype: "editProject" },
    tags: { inventory_id: "I09", subtype: "editTags" },
    dates: { inventory_id: "I09", subtype: "editDates" },
    estimate: { inventory_id: "I09", subtype: "editEstimate" },
    source: { inventory_id: "I09", subtype: "editSource" },
    externalId: { inventory_id: "I09", subtype: "editExternalId" },
    newProject: { inventory_id: "I09", subtype: "newProject" },
    newTag: { inventory_id: "I09", subtype: "newTag" },
    dateChooser: { inventory_id: "I09", subtype: "dateChooser" },
  });
  expect(draftProtectionInteraction).toEqual({
    navigate: { inventory_id: "I10", subtype: "draftNavigate" },
    save: { inventory_id: "I10", subtype: "draftSave" },
    discard: { inventory_id: "I10", subtype: "draftDiscard" },
    cancel: { inventory_id: "I10", subtype: "draftCancel" },
  });
  expect(saveDatesInteraction).toEqual({
    inventory_id: "I12",
    subtype: "saveDates",
  });
  expect(settingsReachabilityInteraction).toEqual({
    serverURL: { inventory_id: "I28", subtype: "serverURL" },
    defaultProfile: { inventory_id: "I28", subtype: "defaultProfile" },
    checkCompatibility: { inventory_id: "I28", subtype: "checkCompatibility" },
  });

  expect(editCategoryForKey("project_id")).toEqual({
    inventory_id: "I09",
    subtype: "editProject",
  });
  expect(editCategoryForKey("project_name")).toEqual({
    inventory_id: "I09",
    subtype: "newProject",
  });
  expect(editCategoryForKey("tags")).toEqual({
    inventory_id: "I09",
    subtype: "editTags",
  });
  expect(editCategoryForKey("tag_names")).toEqual({
    inventory_id: "I09",
    subtype: "newTag",
  });
  expect(editCategoryForKey("due_at")).toEqual({
    inventory_id: "I09",
    subtype: "editDates",
  });
  expect(editCategoryForKey("scheduled_at")).toEqual({
    inventory_id: "I09",
    subtype: "editDates",
  });
  expect(editCategoryForKey("estimate_min")).toEqual({
    inventory_id: "I09",
    subtype: "editEstimate",
  });
  expect(editCategoryForKey("source")).toEqual({
    inventory_id: "I09",
    subtype: "editSource",
  });
  expect(editCategoryForKey("external_id")).toEqual({
    inventory_id: "I09",
    subtype: "editExternalId",
  });
});

it("drives I09 project/tags/estimate/source/externalId and date presets cleanly with client validation", () => {
  const edits: Array<{ key: keyof TaskDraft; value: unknown }> = [];
  const onEdit = (<Key extends keyof TaskDraft>(
    key: Key,
    value: TaskDraft[Key],
  ) => {
    edits.push({ key, value });
  }) as Parameters<typeof ProjectField>[0]["onEdit"];

  const callValueChange = (
    el: ReactElement,
    value: unknown,
    details?: unknown,
  ) =>
    (
      el.props as { onValueChange?: (v: unknown, d?: unknown) => void }
    ).onValueChange?.(value, details);
  const callCreate = (el: ReactElement, query: string) =>
    (el.props as { onCreate?: (q: string) => void }).onCreate?.(query);

  const projectTree = mountTree(
    ProjectField,
    {
      value: projectA,
      projects: (catalog as { projects: never }).projects,
      locked: false,
      onEdit,
    },
    new Set([TaskProjectPicker]),
  );
  callValueChange(
    projectTree.findOne((el) => typeof el.props.onValueChange === "function"),
    projectB,
    { event: new Event("click") },
  );
  expect(edits.at(-1)).toEqual({ key: "project_id", value: projectB });

  // Validate empty/oversized errors before creating newProject via ComboboxCreate.
  const projectCreate = projectTree.findOne(
    (el) => typeof el.props.onCreate === "function",
  );
  callCreate(projectCreate, "   ");
  expect(
    projectTree.findOne((el) => el.props.role === "alert").props.children,
  ).toBe("Enter a project name.");
  callCreate(projectCreate, "Q4 Roadmap");
  expect(edits.at(-1)).toEqual({ key: "project_name", value: "Q4 Roadmap" });
  expect(normalizeNewProjectName("x".repeat(201)).ok).toBe(false);

  // Tags multi-select, newTag validation, and preserving existing tags + deduplication.
  const tagsTree = mountTree(
    TagsField,
    {
      value: [tagA],
      catalogTags: (catalog as { tags: never }).tags,
      locked: false,
      onEdit,
    },
    new Set([TaskTagsPicker]),
  );
  callValueChange(
    tagsTree.findOne((el) => typeof el.props.onValueChange === "function"),
    [`id:${tagA}`, `id:${tagB}`],
    { event: new Event("click") },
  );
  expect(edits.at(-1)).toEqual({ key: "tags", value: [tagA, tagB] });
  expect(sameTagIds([tagA, tagB], [tagB, tagA])).toBe(true);
  expect(toggleTagSelection([tagA], tagA)).toEqual([]);

  callCreate(
    tagsTree.findOne((el) => typeof el.props.onCreate === "function"),
    "ops, design",
  );
  expect(edits.slice(-2)).toEqual([
    { key: "tags", value: [tagA, tagB] },
    { key: "tag_names", value: ["ops"] },
  ]);
  expect(normalizeNewTagNames("", 0).ok).toBe(false);
  expect(normalizeNewTagNames("x".repeat(201), 0).ok).toBe(false);
  expect(normalizeNewTagNames("alpha, beta", 99).ok).toBe(false);
  expect(
    mergePendingTagNames(
      ["ops", "design"],
      ["OPS", "infra"],
      new Set(["design"]),
    ),
  ).toEqual(["ops", "infra"]);

  // Estimate validation & clear.
  const estimateTree = mountTree(
    EstimateField,
    { value: 30, locked: false, onEdit },
    new Set(),
  );
  for (const invalid of ["0", "-5", "1.5", "abc"]) {
    estimateTree
      .findOne((el) => el.props["aria-label"] === "Estimate (minutes)")
      .props.onChange?.({
        currentTarget: { value: invalid },
        nativeEvent: new Event("input"),
      });
    expect(
      estimateTree.findOne((el) => el.props.role === "alert").props.children,
    ).toBeTruthy();
  }
  expect(parseEstimateMinutes("45")).toEqual({ ok: true, value: 45 });
  expect(parseEstimateMinutes("")).toEqual({ ok: true, value: null });
  estimateTree
    .findOne((el) => el.props["aria-label"] === "Estimate (minutes)")
    .props.onChange?.({
      currentTarget: { value: "75" },
      nativeEvent: new Event("input"),
    });
  expect(edits.at(-1)).toEqual({ key: "estimate_min", value: 75 });
  estimateTree
    .findOne((el) => el.props["aria-label"] === "Estimate (minutes)")
    .props.onChange?.({
      currentTarget: { value: "" },
      nativeEvent: new Event("input"),
    });
  expect(edits.at(-1)).toEqual({ key: "estimate_min", value: null });

  // Source & ExternalId validation + masking.
  expect(isValidTaskSource("import")).toBe(true);
  expect(isValidTaskSource("webhook")).toBe(false);
  const sourceTree = mountTree(
    SourceField,
    { value: "manual", locked: false, onEdit },
    new Set(),
  );
  sourceTree
    .findOne((el) => el.props["aria-label"] === "Source")
    .props.onChange?.({
      currentTarget: { value: "import" },
      nativeEvent: new Event("change"),
    });
  expect(edits.at(-1)).toEqual({ key: "source", value: "import" });

  expect(normalizeExternalId("x".repeat(1001)).ok).toBe(false);
  const extTree = mountTree(
    ExternalIdField,
    { value: null, locked: false, onEdit },
    new Set(),
  );
  extTree
    .findOne((el) => el.props.children === "Set external ID")
    .props.onClick?.({});
  extTree
    .findOne((el) => el.props["aria-label"] === "External id")
    .props.onChange?.({ currentTarget: { value: "  jira-99  " } });
  extTree
    .findOne((el) => el.props.children === "Apply")
    .props.onClick?.({ nativeEvent: new Event("click") });
  expect(edits.at(-1)).toEqual({ key: "external_id", value: "jira-99" });

  // Dates presets, calendar validation, wall-clock instant conversion.
  expect(addCalendarDays("2026-11-24", 1)).toBe("2026-11-25");
  expect(applyDatePreset("next_week", "2026-11-24")).toEqual({
    kind: "date",
    date: "2026-12-01",
  });
  expect(dateTimeFromInputs("2026-02-30", "", "UTC")).toBe("invalid");
  expect(dateTimeFromInputs("2026-11-24", "25:00", "UTC")).toBe("invalid");
  const zoned = dateTimeFromInputs("2026-11-24", "09:30", "America/New_York");
  expect(zoned).toMatchObject({
    kind: "instant",
    time_zone: "America/New_York",
  });
  expect(dateInputValue(zoned as Task["due_at"])).toBe("2026-11-24");
  expect(timeInputValue(zoned as Task["due_at"])).toBe("09:30");
  expect(sameTaskTime(zoned as Task["due_at"], zoned as Task["due_at"])).toBe(
    true,
  );

  let chooserOpened = 0;
  const dateTree = mountTree(
    TaskDateField,
    {
      fieldKey: "scheduled_at",
      label: "Scheduled",
      value: null,
      locked: false,
      today: "2026-11-24",
      onEdit,
      onDateChooser: () => {
        chooserOpened += 1;
      },
    },
    new Set([TaskDatePicker]),
  );
  dateTree
    .findOne((el) => typeof el.props.onOpenChange === "function")
    .props.onOpenChange?.(true, { event: new Event("click") });
  expect(chooserOpened).toBe(1);
  expect(
    dateTree.findAll(
      (el) => el.props["data-testid"] === "task-editor-save-dates",
    ),
  ).toHaveLength(0);
  expect(
    dateTree.findAll(
      (el) => el.props.type === "date" || el.props.type === "time",
    ),
  ).toHaveLength(0);
  dateTree
    .findOne((el) => el.props.children === "Tomorrow")
    .props.onClick?.({ nativeEvent: new Event("click") });
  expect(edits.at(-1)).toEqual({
    key: "scheduled_at",
    value: { kind: "date", date: "2026-11-25" },
  });
  (
    dateTree.findOne((el) => el.props["aria-label"] === "Scheduled date input")
      .props as { onValueChange?: (v: unknown, d?: unknown) => void }
  ).onValueChange?.("2026-02-30", {
    event: new Event("change"),
  });
  expect(
    dateTree.findOne((el) => el.props.role === "alert").props.children,
  ).toContain("valid scheduled date");
});

it("wires I09 controls and I12 saveDates inside TaskEditor at base Version-seen and isolates date-only saves", async () => {
  const prevDoc = globalThis.document;
  const prevMatchMedia = globalThis.matchMedia;
  globalThis.document = { activeElement: null } as unknown as Document;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;

  try {
    const submitted: Array<{
      call: TaskCall;
      from_version?: unknown;
      changes?: unknown;
    }> = [];
    const { profiler, started } = createTestProfiler();
    const session = {
      submitTaskIntent(_profile: Task["profile_id"], call: TaskCall) {
        const [[routeName, input]] = route(call);
        submitted.push({
          call,
          from_version: (input as { payload: { from_version?: unknown } })
            .payload.from_version,
          changes: (input as { payload: { changes?: unknown } }).payload
            .changes,
        });
        expect(routeName).toBe("edit");
        return {
          id: 1,
          result: Promise.resolve({
            kind: "settled" as const,
            operation_position: { generation: "initial" as const, seq: 10 },
          }),
        };
      },
    };

    const editor = mountTree(
      TaskEditor as unknown as ComponentType<Record<string, unknown>>,
      {
        task: baseTask,
        session: session as never,
        bridge: { copyText: async () => {} } as never,
        profiler,
        pending: false,
        canWrite: true,
        dismiss: () => {},
        openCreated: () => {},
        openNeighbour: () => {},
        conflictHost: null,
        onConflictView: () => {},
        catalog,
        connection: null,
        relations,
        history: {
          allowed: true,
          entries: undefined,
          context: { task: baseTask.id, title: (id: string) => id },
          result: { current: null },
          open: () => {},
          viewOpen: false,
          watch: () => {},
          release: () => {},
        },
        initialDraft: undefined,
        back: () => {},
      },
      new Set([
        TaskDetails,
        TaskDetailsValue,
        TaskExtraMetadata,
        EditorFooter,
        ProjectField,
        TagsField,
        TaskProjectPicker,
        TaskTagsPicker,
        EstimateField,
        SourceField,
        ExternalIdField,
        TaskDateField,
        TaskDatePicker,
      ]),
    );

    // Due date field receives TaskDatePicker; edit due_at while Task is v1.
    const dueInput = editor.findOne(
      (el) => el.props["aria-label"] === "Due date input",
    );
    (
      dueInput.props as { onValueChange?: (v: unknown, d?: unknown) => void }
    ).onValueChange?.("2026-12-10", {
      event: new Event("change"),
    });

    // Live Task snapshot advances to Version 3 before saving date-only changes!
    const v3Task = fixtureTask({
      ...baseTask,
      version: 3 as Task["version"],
    });
    editor.rerender({
      task: v3Task,
      session: session as never,
      bridge: { copyText: async () => {} } as never,
      profiler,
      pending: false,
      canWrite: true,
      dismiss: () => {},
      openCreated: () => {},
      openNeighbour: () => {},
      conflictHost: null,
      onConflictView: () => {},
      catalog,
      connection: null,
      relations,
      history: {
        allowed: true,
        entries: undefined,
        context: { task: v3Task.id, title: (id: string) => id },
        result: { current: null },
        open: () => {},
        viewOpen: false,
        watch: () => {},
        release: () => {},
      },
      initialDraft: undefined,
      back: () => {},
    });

    // Open date chooser popover once -> fires I09 dateChooser.
    const duePopover = editor
      .findAll((el) => typeof el.props.onOpenChange === "function")
      .find((el) =>
        JSON.stringify(el.props).includes('"aria-label":"Due date"'),
      );
    duePopover?.props.onOpenChange?.(true, { event: new Event("click") });

    // No separate resting Save dates button; footer Save changes routes date-only saves via I12 saveDates at v1.
    expect(
      editor.findAll(
        (el) => el.props["data-testid"] === "task-editor-save-dates",
      ),
    ).toHaveLength(0);
    editor
      .findOne((el) => el.type === "form" && el.props.id === "task-editor-form")
      .props.onSubmit?.({
        preventDefault() {},
        nativeEvent: new Event("submit"),
      });
    await Promise.resolve();

    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.from_version).toBe(1);
    expect(submitted[0]?.changes).toEqual({
      due_at: { kind: "date", date: "2026-12-10" },
    });
    expect(started.some((s) => s.category.subtype === "editDates")).toBe(true);
    expect(started.some((s) => s.category.subtype === "dateChooser")).toBe(
      true,
    );
    expect(started.some((s) => s.category.subtype === "saveDates")).toBe(true);

    // Now edit estimate, scheduled_at, and Source: full Save uses I12 save (not saveDates) at base v3.
    (
      editor.findOne((el) => el.props["aria-label"] === "Scheduled date input")
        .props as { onValueChange?: (v: unknown, d?: unknown) => void }
    ).onValueChange?.("2026-12-11", {
      event: new Event("change"),
    });
    editor
      .findOne((el) => el.props["aria-label"] === "Estimate (minutes)")
      .props.onChange?.({
        currentTarget: { value: "45" },
        nativeEvent: new Event("input"),
      });
    editor
      .findOne((el) => el.props["aria-label"] === "Source")
      .props.onChange?.({
        currentTarget: { value: "agent" },
        nativeEvent: new Event("change"),
      });
    const submitBtn = editor.findOne(
      (el) => el.props.form === "task-editor-form",
    );
    expect(submitBtn.props["aria-disabled"]).toBeUndefined();
    const saveDatesCountBeforeFullSave = started.filter(
      (s) => s.category.subtype === "saveDates",
    ).length;
    editor
      .findOne((el) => el.type === "form" && el.props.id === "task-editor-form")
      .props.onSubmit?.({
        preventDefault() {},
        nativeEvent: new Event("submit"),
      });
    await Promise.resolve();
    expect(submitted).toHaveLength(2);
    expect(submitted[1]?.from_version).toBe(3);
    expect(submitted[1]?.changes).toEqual({
      scheduled_at: { kind: "date", date: "2026-12-11" },
      estimate_min: 45,
      source: "agent",
    });
    expect(started.some((s) => s.category.subtype === "editSource")).toBe(true);
    expect(started.some((s) => s.category.subtype === "save")).toBe(true);
    expect(
      started.filter((s) => s.category.subtype === "saveDates").length,
    ).toBe(saveDatesCountBeforeFullSave);
    editor.unmount();
  } finally {
    globalThis.document = prevDoc;
    globalThis.matchMedia = prevMatchMedia;
  }
});

it("builds exact command payloads (newProject clears project_id, newTag keeps existing tags, editTaskDates only writes dates, resolutionCall carries all 9 fields)", () => {
  // newProject clears project_id to null while carrying project_name; picking project_id clears project_name.
  let state = editorReducer(initialEditorState(undefined), {
    type: "change",
    task: baseTask,
    key: "project_name",
    value: "New Space",
  } as EditorAction);
  expect(state.draft?.values.project_id).toBeNull();
  expect(state.draft?.values.project_name).toBe("New Space");

  if (!state.draft) throw new Error("Expected draft after project_name edit");
  const [[newProjRoute, newProjInput]] = route(
    editTask(baseTask, state.draft.values, baseTask.version),
  );
  expect(newProjRoute).toBe("edit");
  expect((newProjInput as { payload: unknown }).payload).toEqual({
    from_version: 1,
    changes: { project_id: null, project_name: "New Space" },
  });

  state = editorReducer(state, {
    type: "change",
    task: baseTask,
    key: "project_id",
    value: projectB,
  } as EditorAction);
  expect(state.draft?.values.project_name).toBeUndefined();

  // newTag preserves existing tags alongside tag_names.
  const taggedState = editorReducer(initialEditorState(undefined), {
    type: "change",
    task: baseTask,
    key: "tag_names",
    value: ["ops"],
  } as EditorAction);
  if (!taggedState.draft) {
    throw new Error("Expected draft after tag_names edit");
  }
  const [[, tagInput]] = route(
    editTask(baseTask, taggedState.draft.values, baseTask.version),
  );
  expect((tagInput as { payload: unknown }).payload).toEqual({
    from_version: 1,
    changes: { tags: [tagA], tag_names: ["ops"] },
  });

  // editTaskDates writes ONLY due_at/scheduled_at even if other draft values differ.
  const mixedDraft: TaskDraft = {
    title: "Changed title",
    description: baseTask.description,
    priority: baseTask.priority,
    energy: baseTask.energy,
    due_at: { kind: "date", date: "2026-12-20" } as Task["due_at"],
  };
  const [[datesRoute, datesInput]] = route(
    editTaskDates(baseTask, mixedDraft, 1 as Task["version"]),
  );
  expect(datesRoute).toBe("edit");
  expect((datesInput as { payload: unknown }).payload).toEqual({
    from_version: 1,
    changes: { due_at: { kind: "date", date: "2026-12-20" } },
  });
  expect(hasDirtyDates({ base: baseTask, values: mixedDraft })).toBe(true);
  expect(hasNonDateFieldChanges({ base: baseTask, values: mixedDraft })).toBe(
    true,
  );
  expect(fieldsDirty({ base: baseTask, values: mixedDraft })).toBe(true);
  expect(editorDirty({ base: baseTask, values: mixedDraft })).toBe(true);

  // createSeries includes new metadata & strips external_id/from_version.
  const series: SeriesRecurrence = {
    dtstart: { kind: "date", date: "2026-12-01" } as NonNullable<
      ContractTask["due_at"]
    >,
    rrule: "FREQ=WEEKLY",
    exdate: [],
  };
  const [[seriesRoute, seriesInput]] = route(
    createSeries(
      fixtureTask({ ...baseTask, external_id: "hidden-ext-secret" }),
      {
        title: "Recurring",
        description: null,
        priority: "P2",
        energy: 2,
        project_name: "New Space",
        tag_names: ["ops"],
        source: "import",
        estimate_min: 50,
      },
      series,
    ),
  );
  expect(seriesRoute).toBe("createSeries");
  expect(JSON.stringify(seriesInput)).not.toContain("hidden-ext-secret");
  expect(
    (seriesInput as { payload: { task: Record<string, unknown> } }).payload
      .task,
  ).toMatchObject({
    project_id: null,
    project_name: "New Space",
    tag_names: ["ops"],
    source: "import",
    estimate_min: 50,
  });

  // resolutionCall carries all 9 MergeValues fields against latest.version.
  const latest = fixtureTask({ version: 5 as Task["version"] });
  const merged = valuesOf({
    ...latest,
    title: "Merged",
    project_id: projectB,
    tags: [tagB],
    due_at: { kind: "date", date: "2026-12-30" } as Task["due_at"],
    scheduled_at: { kind: "date", date: "2026-12-28" } as Task["scheduled_at"],
    estimate_min: 120,
  });
  const [[resRoute, resInput]] = route(resolutionCall(latest, merged));
  expect(resRoute).toBe("edit");
  expect((resInput as { payload: unknown }).payload).toEqual({
    from_version: 5,
    changes: {
      title: "Merged",
      project_id: projectB,
      tags: [tagB],
      due_at: { kind: "date", date: "2026-12-30" },
      scheduled_at: { kind: "date", date: "2026-12-28" },
      estimate_min: 120,
    },
  });
});

it("keeps External id masked in SSR HTML, never draws 'Cancel' in TaskEditor, and avoids duplicating filled External id", () => {
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;

  const secretTask = fixtureTask({
    ...baseTask,
    external_id: "private-fixture-id",
  });
  const html = renderToStaticMarkup(
    <TaskEditor
      task={secretTask}
      session={{} as never}
      bridge={{ copyText: async () => {} } as never}
      pending={false}
      canWrite={true}
      dismiss={() => {}}
      openCreated={() => {}}
      openNeighbour={() => {}}
      relations={relations}
      history={{
        allowed: true,
        entries: undefined,
        context: { task: secretTask.id, title: (id) => id },
        result: { current: null },
        open: () => {},
        viewOpen: false,
        watch: () => {},
        release: () => {},
      }}
      conflictHost={null}
      onConflictView={() => {}}
      catalog={catalog}
      connection={null}
      initialDraft={undefined}
      back={() => {}}
    />,
  );
  expect(html).not.toContain("private-fixture-id");
  expect(html).not.toContain("Cancel");
  expect(html).toContain("Edit external ID");
  expect(html.match(/aria-label="Reveal External id"/g)).toHaveLength(1);
  expect(html).not.toContain("Set external ID");

  const emptyMeta = renderToStaticMarkup(
    <TaskExtraMetadata
      task={baseTask}
      values={baseTask}
      locked={false}
      onEdit={() => {}}
    />,
  );
  expect(emptyMeta).toContain("Additional details");
  expect(emptyMeta).toContain('aria-expanded="false"');
  expect(emptyMeta).not.toContain("Set external ID");
  expect(
    renderToStaticMarkup(
      <ExternalIdField value={null} locked={false} onEdit={() => {}} />,
    ),
  ).toContain("Set external ID");
  expect(
    renderToStaticMarkup(
      <SourceField value="manual" locked={false} onEdit={() => {}} />,
    ),
  ).toContain('aria-label="Source"');
});

it("uses only theme CSS custom properties defined in index.css across new control stylesheets", async () => {
  const fsSpecifier = "node:fs/promises";
  const { readFile } = (await import(/* @vite-ignore */ fsSpecifier)) as {
    readFile(path: URL, encoding: "utf8"): Promise<string>;
  };
  const indexCss = await readFile(
    new URL("../index.css", import.meta.url),
    "utf8",
  );
  const definedTokens = new Set(
    [...indexCss.matchAll(/(--[a-z0-9-]+)\s*:/giu)].map((match) => match[1]),
  );
  const runtimeUiSdkTokens = new Set(["--anchor-width"]);
  const stylesheets = [
    ["task-editor-controls.css", "./task-editor-controls.css"],
    ["task-date-picker.css", "./task-date-picker.css"],
    ["task-pickers.css", "./task-pickers.css"],
    ["reachability-settings.css", "../settings/reachability-settings.css"],
  ] as const;
  for (const [name, relPath] of stylesheets) {
    const css = await readFile(new URL(relPath, import.meta.url), "utf8");
    expect(css, `Forbidden token in ${name}`).not.toMatch(
      /--(?:tint-)?warning|--popover/,
    );
    const refs = [...css.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/giu)].map(
      (match) => match[1],
    );
    expect(refs.length).toBeGreaterThan(0);
    for (const token of refs) {
      expect(
        definedTokens.has(token) || runtimeUiSdkTokens.has(token),
        `Undefined CSS token ${token} in ${name}`,
      ).toBe(true);
    }
  }
});
