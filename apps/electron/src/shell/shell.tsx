import type { ProfileSnapshot } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { Button } from "@ui-sdk/react/button";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import { type Appearance, AppearanceSettings } from "./appearance.tsx";
import { Icon } from "./icons.tsx";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "./interaction.ts";
import {
  useDetailDivider,
  useViewportFrameInteractions,
} from "./layout-interactions.ts";
import {
  CompactNavigation,
  type OrderControl,
  type PlanningOrder,
  type PlanningView,
  type ProfileNavigation,
  planningViews,
  type ShellAction,
  type ShellPage,
  Sidebar,
  type ViewCounts,
} from "./navigation.tsx";
import "./shell.css";
import {
  createVisibleCountStore,
  useVisibleCount,
  type VisibleCountStore,
} from "./visible-count.ts";

function WideVisibleCount({ store }: { store: VisibleCountStore }) {
  const visibleCount = useVisibleCount(store);
  if (visibleCount === undefined) return null;
  return (
    <span>
      {visibleCount} {visibleCount === 1 ? "task" : "tasks"} here
    </span>
  );
}

const compactQuery = `(width < ${wideWindowWidth}px)`;

type Focus = "heading" | "settings" | "mode";
type Pending = {
  interaction: ShellInteraction | undefined;
  focus?: Focus;
  compact?: boolean;
};

type PlanningContent = {
  eyebrow?: string;
  actions?: ReactNode;
  toolbar?: ReactNode;
  status?: ReactNode;
  list?: ReactNode;
  footer?: ReactNode;
};
type Projects = ProfileSnapshot["catalog"]["projects"];
type ProjectId = Projects[number]["id"];

export function Shell({
  setCompact,
  profiler,
  profile,
  counts,
  projects,
  compactActions,
  planning,
  queryViewResult,
  detail,
  detailLabel,
  takeover,
  record,
  settings,
  host,
  closeSettingsSignal,
  toggleCompactSignal,
  toggleAppearanceSignal,
  focusOnMount,
}: {
  setCompact: (compact: boolean) => Promise<void>;
  profiler?: ShellProfiler;
  profile?: ProfileNavigation;
  counts?: ViewCounts;
  projects?: Projects;
  compactActions?: readonly ShellAction[];
  planning?: (
    view: PlanningView,
    compact: boolean,
    observation: ShellInteraction | undefined,
    project: ProjectId | undefined,
    setVisibleCount: (count: number | undefined) => void,
    order: OrderControl,
    selectView?: (view: PlanningView, event?: Event) => void,
  ) => PlanningContent;
  queryViewResult?: boolean;
  /** The remote host in use and its route. */
  host?: ReactNode;
  detail?: ReactNode;
  detailLabel?: string;
  // A view that takes the window's work area: Wide keeps the sidebar and puts it in place of the list and
  // the details, Compact gives it the whole window. The list and the details stay mounted underneath,
  // hidden, with their state.
  takeover?: ReactNode;
  // A full record of the selected Task (its History): Wide puts it in the main pane, in place of the list, and keeps the
  // details on the right; Compact has no room for both and the host draws it over the window.
  record?: ReactNode;
  settings?: ReactNode;
  closeSettingsSignal?: number | undefined;
  toggleCompactSignal?: number | undefined;
  toggleAppearanceSignal?: number | undefined;
  focusOnMount?: boolean;
}) {
  const [view, setView] = useState<PlanningView>("all");
  const [projectId, setProjectId] = useState<ProjectId>();
  const [order, setOrder] = useState<PlanningOrder>("planning");
  const [visibleCountStore] = useState(() => createVisibleCountStore());
  const [viewInteraction, setViewInteraction] = useState<ShellInteraction>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [compact, setCompactViewport] = useState(
    () => matchMedia(compactQuery).matches,
  );
  const [sidebarShown, setSidebarShown] = useState(false);
  const [appearance, setAppearance] = useState<Appearance>(() =>
    document.documentElement.dataset.appearance === "dark" ||
    (document.documentElement.dataset.appearance !== "light" &&
      matchMedia("(prefers-color-scheme: dark)").matches)
      ? "dark"
      : "light",
  );
  const [error, setError] = useState("");
  const shell = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const modeButton = useRef<HTMLButtonElement>(null);
  const compactMenu = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const pending = useRef<Pending | undefined>(undefined);
  const resizing = useRef(false);
  const focusAfterResize = useRef(false);
  useViewportFrameInteractions({ profiler, paneRef: pane, compact });
  const divider = useDetailDivider({ profiler, shellRef: shell, compact });
  const lastCloseSettingsSignal = useRef(closeSettingsSignal);
  const lastToggleCompactSignal = useRef(toggleCompactSignal);
  const lastToggleAppearanceSignal = useRef(toggleAppearanceSignal);
  const page = settingsOpen ? "settings" : view;
  const project = projects?.find(({ id }) => id === projectId);
  const recordShown = !compact && !settingsOpen && Boolean(record);
  const sidebarVisible =
    !compact && (Boolean(takeover) || !detail || sidebarShown);
  const orderControl = { value: order, select: changeOrder };
  const content = settingsOpen
    ? undefined
    : planning?.(
        view,
        compact,
        viewInteraction,
        project?.id,
        visibleCountStore.set,
        orderControl,
        (next, event) => select(next, event),
      );

  useLayoutEffect(() => {
    if (
      closeSettingsSignal !== undefined &&
      closeSettingsSignal !== lastCloseSettingsSignal.current
    ) {
      lastCloseSettingsSignal.current = closeSettingsSignal;
      setSettingsOpen(false);
    }
  }, [closeSettingsSignal]);

  useLayoutEffect(() => {
    if (
      toggleCompactSignal !== undefined &&
      toggleCompactSignal !== lastToggleCompactSignal.current
    ) {
      lastToggleCompactSignal.current = toggleCompactSignal;
      void changeMode(undefined);
    }
  });

  useLayoutEffect(() => {
    if (
      toggleAppearanceSignal !== undefined &&
      toggleAppearanceSignal !== lastToggleAppearanceSignal.current
    ) {
      lastToggleAppearanceSignal.current = toggleAppearanceSignal;
      const current =
        document.documentElement.dataset.appearance === "dark" ||
        (document.documentElement.dataset.appearance !== "light" &&
          appearance === "dark")
          ? "dark"
          : "light";
      const next: Appearance = current === "dark" ? "light" : "dark";
      document.documentElement.dataset.appearance = next;
      setAppearance(next);
    }
  }, [toggleAppearanceSignal, appearance]);

  useLayoutEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  useLayoutEffect(() => {
    const media = matchMedia(compactQuery);
    const changed = () => {
      focusAfterResize.current =
        document.activeElement?.closest(
          "[data-shell-navigation], .shell-menu",
        ) != null;
      setCompactViewport(media.matches);
    };
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);

  useEffect(
    () => () => {
      pending.current?.interaction?.end("superseded");
      pending.current = undefined;
    },
    [],
  );

  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    const result = pending.current;
    const targetForMode = compact
      ? settingsOpen
        ? backButton.current
        : compactMenu.current
      : modeButton.current;
    if (focusAfterResize.current) {
      focusAfterResize.current = false;
      targetForMode?.focus();
    }
    if (!result || (result.compact !== undefined && result.compact !== compact))
      return;
    pending.current = undefined;
    if (result.focus === "heading") heading.current?.focus();
    if (result.focus === "settings")
      (compact ? compactMenu.current : settingsButton.current)?.focus();
    if (result.focus === "mode") targetForMode?.focus();
    if (result.interaction) {
      heading.current?.getBoundingClientRect();
      commitLayout(result.interaction, error ? "failed" : "completed");
    }
  });

  function begin(
    category: InteractionCategory,
    event: Event | undefined,
    target: Omit<Pending, "interaction"> = {},
  ) {
    pending.current?.interaction?.end("superseded");
    pending.current = {
      ...target,
      interaction: profiler?.startInteraction(category, {
        mode: compact ? "compact" : "full",
        input_kind: inputKind(event),
      }),
    };
    setError("");
  }

  function select(next: ShellPage, event: Event | undefined, id?: ProjectId) {
    if (next === page && id === projectId) return;
    const category =
      next === "settings"
        ? ({ inventory_id: "I28", subtype: "openSettings" } as const)
        : ({ inventory_id: "I04", subtype: "viewSwitch" } as const);
    begin(category, event, { focus: "heading" });
    setSettingsOpen(next === "settings");
    if (next === "settings") setViewInteraction(undefined);
    else {
      publishQueryInteraction();
      visibleCountStore.set(undefined);
      setProjectId(id);
      setView(next);
    }
  }

  function publishQueryInteraction() {
    const current = pending.current;
    if (queryViewResult && current) {
      setViewInteraction(current.interaction);
      current.interaction = undefined;
    }
  }

  function changeOrder(next: PlanningOrder, event: Event | undefined) {
    if (order === next) return;
    begin({ inventory_id: "I05", subtype: "order" }, event);
    publishQueryInteraction();
    setOrder(next);
  }

  function closeSettings(event: Event) {
    begin({ inventory_id: "I28", subtype: "closeSettings" }, event, {
      focus: "settings",
    });
    setSettingsOpen(false);
  }

  async function changeMode(event?: Event) {
    if (resizing.current) return;
    resizing.current = true;
    const next = !compact;
    begin({ inventory_id: "I08", subtype: "toggleCompact" }, event, {
      compact: next,
      focus: "mode",
    });
    const result = pending.current;
    try {
      await setCompact(next);
      setCompactViewport(matchMedia(compactQuery).matches);
    } catch {
      if (result && pending.current === result) delete result.compact;
      setError("Could not resize the window.");
    } finally {
      resizing.current = false;
    }
  }

  return (
    <div
      ref={shell}
      className="todo-shell flex h-dvh overflow-hidden"
      data-layout={compact ? "compact" : "full"}
    >
      {sidebarVisible && (
        <Sidebar
          page={page}
          profile={profile}
          counts={counts}
          projects={projects}
          project={project?.id}
          selectProject={(id, event) => select("all", event, id)}
          select={select}
          settingsRef={settingsButton}
          host={host}
        />
      )}
      <main
        ref={pane}
        hidden={
          Boolean(takeover) ||
          recordShown ||
          (compact && Boolean(detail) && !settingsOpen)
        }
        className="shell-pane flex min-w-0 grow flex-col"
        aria-labelledby="view-title"
      >
        {!compact && detail && (
          <Button
            className="shell-control shell-sidebar-toggle"
            aria-label={sidebarShown ? "Hide sidebar" : "Show sidebar"}
            aria-expanded={sidebarShown}
            onClick={() => setSidebarShown(!sidebarShown)}
          >
            <Icon name="panel" />
          </Button>
        )}
        <header className="shell-header flex justify-between gap-4">
          <div className="min-w-0">
            {compact && settingsOpen && (
              <Button
                ref={backButton}
                className="shell-control shell-back"
                data-shell-navigation
                onClick={(event) => closeSettings(event.nativeEvent)}
              >
                <Icon name="back" />
                Back to tasks
              </Button>
            )}
            {compact && !settingsOpen && (
              <div data-shell-navigation>
                <CompactNavigation
                  view={view}
                  title={project?.name}
                  profile={profile}
                  counts={counts}
                  visibleCountStore={visibleCountStore}
                  actions={compactActions}
                  order={view === "all" ? orderControl : undefined}
                  projects={projects}
                  project={project?.id}
                  selectProject={(id, event) => select("all", event, id)}
                  select={select}
                  expand={(event) => {
                    void changeMode(event);
                  }}
                  triggerRef={compactMenu}
                  heading={heading}
                />
              </div>
            )}
            {content?.eyebrow && !compact && (
              <p className="shell-eyebrow">{content.eyebrow}</p>
            )}
            <h1
              ref={heading}
              id="view-title"
              tabIndex={-1}
              className={compact && !settingsOpen ? "sr-only" : undefined}
            >
              {settingsOpen
                ? "Settings"
                : (project?.name ?? planningViews[view])}
            </h1>
            {counts && !compact && !settingsOpen && (
              <div className="shell-pulses">
                {view !== "overdue" && counts.overdue > 0 && (
                  <Button
                    className="shell-pulse"
                    data-tone="danger"
                    onClick={(event) => select("overdue", event.nativeEvent)}
                  >
                    {counts.overdue} overdue
                  </Button>
                )}
                {view !== "today" && counts.today > 0 && (
                  <Button
                    className="shell-pulse"
                    data-tone="primary"
                    onClick={(event) => select("today", event.nativeEvent)}
                  >
                    {counts.today} for today
                  </Button>
                )}
                <WideVisibleCount store={visibleCountStore} />
              </div>
            )}
          </div>
          <div className="shell-actions flex items-start gap-2">
            {!compact && !settingsOpen && (
              <Button
                ref={modeButton}
                className="shell-control"
                data-shell-navigation
                aria-label="Compact mode"
                title="Compact mode"
                onClick={(event) => changeMode(event.nativeEvent)}
              >
                <Icon name="compact" />
              </Button>
            )}
            {!settingsOpen && content?.actions}
          </div>
        </header>
        {compact && !settingsOpen && host}
        <div role="alert">{error}</div>
        {settingsOpen ? (
          <div className="shell-settings">
            <AppearanceSettings
              appearance={appearance}
              onChange={(next, event) => {
                begin({ inventory_id: "I28", subtype: "theme" }, event);
                setAppearance(next);
              }}
            />
            {settings}
          </div>
        ) : (
          <>
            {content?.toolbar}
            {content?.status}
            {content?.list && <div className="shell-list">{content.list}</div>}
            {content?.footer}
          </>
        )}
      </main>
      {recordShown && <div className="shell-record">{record}</div>}
      {!compact && !settingsOpen && detail && !takeover && (
        <hr
          ref={divider.separatorRef}
          className="shell-divider"
          aria-orientation="vertical"
          aria-label="Resize detail pane"
          aria-valuemin={280}
          aria-valuemax={640}
          aria-valuenow={divider.currentWidth()}
          tabIndex={0}
          onPointerDown={divider.onPointerDown}
          onKeyDown={divider.onKeyDown}
        />
      )}
      {!settingsOpen && detail && (
        <aside
          className="shell-detail"
          aria-label={detailLabel ?? "Task details"}
          hidden={Boolean(takeover)}
        >
          {detail}
        </aside>
      )}
      {takeover && <div className="shell-takeover">{takeover}</div>}
    </div>
  );
}
