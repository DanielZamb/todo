import { expect, it } from "@effect/vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import { CalendarDatePopover, TaskDatePicker } from "./task-date-picker.tsx";
import type { TaskTime } from "./task-editor-dates-state.ts";

let mounting = false;
let currentStates: unknown[] = [];
let stateIdx = 0;
let idCounter = 0;
let rerenderCurrent: (() => void) | undefined;

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  const realHooks = { id: actual.useId, state: actual.useState };
  return {
    ...actual,
    useId() {
      if (!mounting) return realHooks.id();
      idCounter += 1;
      return `dp-id-${idCounter}`;
    },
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
  onClick?: (event: unknown) => void;
  onChange?: (event: unknown) => void;
  onOpenChange?: (open: boolean, details?: unknown) => void;
  onValueChange?: (value: unknown, details?: unknown) => void;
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
    idCounter = 0;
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

it("renders zero native date or time inputs in SSR and mounted trees", () => {
  const sampleDate: TaskTime = {
    kind: "date",
    date: "2026-11-24" as Extract<TaskTime, { kind: "date" }>["date"],
  };
  const ssr = renderToStaticMarkup(
    <TaskDatePicker
      label="Due"
      value={sampleDate}
      locked={false}
      today="2026-11-24"
      onChange={() => {}}
    />,
  );
  expect(ssr).not.toContain('type="date"');
  expect(ssr).not.toContain('type="time"');
  expect(ssr).toContain('aria-label="Due date"');

  const popoverSsr = renderToStaticMarkup(
    <CalendarDatePopover
      label="Exclude date"
      buttonLabel="Exclude date…"
      today="2026-11-24"
      disabled={false}
      onPick={() => {}}
    />,
  );
  expect(popoverSsr).not.toContain('type="date"');
  expect(popoverSsr).toContain("Exclude date…");
});

it("drives presets, calendar, DateInput, 12h TimeInput, IANA time zone, Clear date, and locked guard", () => {
  const changes: Array<TaskTime> = [];
  const zones: string[] = [];
  let opened = 0;

  const baseProps = {
    label: "Due",
    value: null as TaskTime,
    locked: false,
    today: "2026-11-24",
    allowClear: true,
    allowTime: true,
    allowFloatingZone: true,
    onOpen: () => {
      opened += 1;
    },
    onChange: (next: TaskTime) => {
      changes.push(next);
    },
    onTimeZoneChange: (zone: string) => {
      zones.push(zone);
    },
  };

  const tree = renderPicker(TaskDatePicker, baseProps);
  expect(
    tree.findAll((el) => el.props.type === "date" || el.props.type === "time"),
  ).toHaveLength(0);

  // Quick presets: Today, Tomorrow, Next week
  tree
    .findOne((el) => typeof el.props.onOpenChange === "function")
    .props.onOpenChange?.(true, { event: new Event("click") });
  expect(opened).toBe(1);

  tree
    .findOne((el) => el.props.children === "Today")
    .props.onClick?.({ nativeEvent: new Event("click") });
  expect(changes.at(-1)).toEqual({ kind: "date", date: "2026-11-24" });

  tree
    .findOne((el) => el.props.children === "Next week")
    .props.onClick?.({ nativeEvent: new Event("click") });
  expect(changes.at(-1)).toEqual({ kind: "date", date: "2026-12-01" });

  // Calendar pick
  tree
    .findOne(
      (el) =>
        typeof el.props.onValueChange === "function" &&
        el.props.mode === "single",
    )
    .props.onValueChange?.("2026-12-03", { event: new Event("click") });
  expect(changes.at(-1)).toEqual({ kind: "date", date: "2026-12-03" });

  // Invalid & valid DateInput
  const dateInput = tree.findOne(
    (el) => el.props["aria-label"] === "Due date input",
  );
  dateInput.props.onValueChange?.("2026-02-30", { event: new Event("input") });
  expect(
    tree.findOne((el) => el.props.role === "alert").props.children,
  ).toContain("valid due date");

  dateInput.props.onValueChange?.("2026-12-15", { event: new Event("change") });
  expect(changes.at(-1)).toEqual({ kind: "date", date: "2026-12-15" });

  // + Add time -> 12h TimeInput -> IANA zone -> Floating -> Remove time
  tree.rerender({
    ...baseProps,
    value: { kind: "date", date: "2026-12-15" },
  });
  tree
    .findOne((el) => el.props.children === "+ Add time")
    .props.onClick?.({ nativeEvent: new Event("click") });
  expect(changes.at(-1)?.kind).toBe("instant");

  const instant = changes.at(-1) as Extract<TaskTime, { kind: "instant" }>;
  tree.rerender({ ...baseProps, value: instant });

  const timeInput = tree.findOne((el) => el.props["aria-label"] === "Due time");
  expect(timeInput.props.hourCycle).toBe(12);
  timeInput.props.onValueChange?.("14:45", { event: new Event("change") });
  expect(changes.at(-1)).toMatchObject({ kind: "instant" });

  const zoneSelect = tree.findOne(
    (el) => el.props["aria-label"] === "Due time zone",
  );
  zoneSelect.props.onChange?.({
    currentTarget: { value: "Europe/London" },
    nativeEvent: new Event("change"),
  });
  expect(zones.at(-1)).toBe("Europe/London");
  expect(changes.at(-1)).toMatchObject({
    kind: "instant",
    time_zone: "Europe/London",
  });

  zoneSelect.props.onChange?.({
    currentTarget: { value: "" },
    nativeEvent: new Event("change"),
  });
  expect(changes.at(-1)).toEqual({ kind: "date", date: "2026-12-15" });

  tree.rerender({ ...baseProps, value: instant });
  tree
    .findOne((el) => el.props["aria-label"] === "Remove due time")
    .props.onClick?.({ nativeEvent: new Event("click") });
  expect(changes.at(-1)).toEqual({ kind: "date", date: "2026-12-15" });

  // Clear date when allowClear=true vs hidden when allowClear=false
  tree
    .findOne((el) => el.props.children === "Clear date")
    .props.onClick?.({ nativeEvent: new Event("click") });
  expect(changes.at(-1)).toBeNull();

  tree.rerender({ ...baseProps, value: instant, allowClear: false });
  expect(tree.findAll((el) => el.props.children === "Clear date")).toHaveLength(
    0,
  );

  // Locked blocks open & controls
  const beforeLockCount = changes.length;
  tree.rerender({ ...baseProps, locked: true, value: instant });
  expect(
    tree.findOne((el) => el.props["aria-label"] === "Due date").props.disabled,
  ).toBe(true);
  tree
    .findOne((el) => typeof el.props.onOpenChange === "function")
    .props.onOpenChange?.(true, { event: new Event("click") });
  expect(opened).toBe(1);
  expect(changes.length).toBe(beforeLockCount);
});

it("overrides ui-sdk 24px date-picker-trigger box sizing on text date triggers", async () => {
  const fsSpecifier = "node:fs/promises";
  const { readFile } = (await import(/* @vite-ignore */ fsSpecifier)) as {
    readFile(path: URL, encoding: "utf8"): Promise<string>;
  };
  const css = await readFile(
    new URL("./task-date-picker.css", import.meta.url),
    "utf8",
  );
  const triggerRule = css.match(
    /\.task-date-trigger\[data-slot="date-picker-trigger"\][\s\S]*?\}/u,
  )?.[0];
  expect(triggerRule).toBeDefined();
  expect(triggerRule).toContain("width: auto;");
  expect(triggerRule).toContain("height: auto;");
  expect(triggerRule).toContain("overflow-wrap: break-word;");

  const calendarAddRule = css.match(
    /\.task-date-calendar-add\[data-slot="date-picker-trigger"\][\s\S]*?\}/u,
  )?.[0];
  expect(calendarAddRule).toBeDefined();
  expect(calendarAddRule).toContain("width: auto;");
  expect(calendarAddRule).toContain("height: auto;");

  expect(css).toContain(
    "max-block-size: min(460px, var(--available-height, calc(100dvh - 16px)));",
  );
  expect(css).toContain("overflow-y: auto;");
  expect(css).toContain("@media (max-height: 560px), (max-width: 720px)");

  const compactCss = await readFile(
    new URL("./task-editor-compact.css", import.meta.url),
    "utf8",
  );
  expect(compactCss).toContain('section:not([data-group="When"])');

  const controlsCss = await readFile(
    new URL("./task-editor-controls.css", import.meta.url),
    "utf8",
  );
  expect(controlsCss).not.toContain(".task-date-popover");
  expect(controlsCss).not.toContain(".task-date-presets");
});
