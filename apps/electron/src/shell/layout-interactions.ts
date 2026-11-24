import type { InteractionCategory } from "@todo/profiler";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
} from "react";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";

export const layoutInteraction = {
  scrollFrame: { inventory_id: "I08", subtype: "scrollFrame" },
  scrollSettled: { inventory_id: "I08", subtype: "scrollSettled" },
  resizeFrame: { inventory_id: "I08", subtype: "resizeFrame" },
  resizeSettled: { inventory_id: "I08", subtype: "resizeSettled" },
  moveDivider: { inventory_id: "I08", subtype: "moveDivider" },
  toggleGroup: { inventory_id: "I08", subtype: "toggleGroup" },
} as const satisfies Record<string, InteractionCategory>;

export const DETAIL_WIDTH_DEFAULT = 400;
export const DETAIL_WIDTH_MIN = 280;
export const DETAIL_WIDTH_MAX = 640;

type FrameHandle = number;
type TimerHandle = ReturnType<typeof setTimeout>;

export function createFrameSettleObserver({
  profiler,
  frameCategory,
  settledCategory,
  getMode,
  settleMs = 150,
  requestFrame = (cb) => requestAnimationFrame(cb),
  cancelFrame = (id) => cancelAnimationFrame(id),
  setTimer = (cb, ms) => setTimeout(cb, ms),
  clearTimer = (id) => clearTimeout(id),
}: {
  readonly profiler?: ShellProfiler;
  readonly frameCategory: InteractionCategory;
  readonly settledCategory: InteractionCategory;
  readonly getMode: () => "compact" | "full";
  readonly settleMs?: number;
  readonly requestFrame?: (cb: () => void) => FrameHandle;
  readonly cancelFrame?: (id: FrameHandle) => void;
  readonly setTimer?: (cb: () => void, ms: number) => TimerHandle;
  readonly clearTimer?: (id: TimerHandle) => void;
}) {
  let frame: ShellInteraction | undefined;
  let settled: ShellInteraction | undefined;
  let pendingRaf: FrameHandle | undefined;
  let pendingTimer: TimerHandle | undefined;
  let disposed = false;

  return {
    notify(inputKind: "keyboard" | "pointer" | "unknown") {
      if (disposed || !profiler) return;
      const mode = getMode();
      if (pendingRaf === undefined) {
        frame = profiler.startInteraction(frameCategory, {
          mode,
          input_kind: inputKind,
        });
        pendingRaf = requestFrame(() => {
          pendingRaf = undefined;
          const active = frame;
          frame = undefined;
          active?.resultCommitted({
            render_stage: "presented_frame",
            correct: true,
            outcome: "completed",
          });
          active?.end("completed");
        });
      }
      if (settled === undefined) {
        settled = profiler.startInteraction(settledCategory, {
          mode,
          input_kind: inputKind,
        });
      }
      if (pendingTimer !== undefined) clearTimer(pendingTimer);
      pendingTimer = setTimer(() => {
        pendingTimer = undefined;
        const active = settled;
        settled = undefined;
        active?.resultCommitted({
          render_stage: "layout_complete",
          correct: true,
          outcome: "completed",
        });
        active?.end("completed");
      }, settleMs);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (pendingRaf !== undefined) {
        cancelFrame(pendingRaf);
        pendingRaf = undefined;
      }
      if (pendingTimer !== undefined) {
        clearTimer(pendingTimer);
        pendingTimer = undefined;
      }
      frame?.end("superseded");
      frame = undefined;
      settled?.end("superseded");
      settled = undefined;
    },
  };
}

export function useViewportFrameInteractions({
  profiler,
  paneRef,
  compact,
}: {
  readonly profiler?: ShellProfiler;
  readonly paneRef: RefObject<HTMLElement | null>;
  readonly compact: boolean;
}) {
  const compactRef = useRef(compact);
  compactRef.current = compact;

  useEffect(() => {
    if (!profiler || typeof requestAnimationFrame !== "function") return;
    const mode = () => (compactRef.current ? "compact" : "full");
    let scrollInput: "keyboard" | "pointer" | "unknown" = "unknown";
    const scrollObserver = createFrameSettleObserver({
      profiler,
      frameCategory: layoutInteraction.scrollFrame,
      settledCategory: layoutInteraction.scrollSettled,
      getMode: mode,
    });
    const resizeObserver = createFrameSettleObserver({
      profiler,
      frameCategory: layoutInteraction.resizeFrame,
      settledCategory: layoutInteraction.resizeSettled,
      getMode: mode,
    });

    const pane = paneRef.current;
    const onPointerGesture = () => {
      scrollInput = "pointer";
    };
    const onKeyScroll = () => {
      scrollInput = "keyboard";
    };
    const onScroll = () => scrollObserver.notify(scrollInput);
    const onResize = () => {
      compactRef.current = matchMedia(`(width < ${wideWindowWidth}px)`).matches;
      resizeObserver.notify("unknown");
    };

    pane?.addEventListener("wheel", onPointerGesture, { passive: true });
    pane?.addEventListener("touchmove", onPointerGesture, { passive: true });
    pane?.addEventListener("keydown", onKeyScroll, { passive: true });
    pane?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      pane?.removeEventListener("wheel", onPointerGesture);
      pane?.removeEventListener("touchmove", onPointerGesture);
      pane?.removeEventListener("keydown", onKeyScroll);
      pane?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      scrollObserver.dispose();
      resizeObserver.dispose();
    };
  }, [profiler, paneRef]);
}

export function clampDetailWidth(
  width: number,
  containerWidth: number,
  minWidth = DETAIL_WIDTH_MIN,
  maxWidth = DETAIL_WIDTH_MAX,
) {
  const upper =
    containerWidth > 0
      ? Math.max(minWidth, Math.min(maxWidth, Math.floor(containerWidth * 0.5)))
      : maxWidth;
  return Math.min(Math.max(Math.round(width), minWidth), upper);
}

export function createDividerController({
  profiler,
  shellRef,
  separatorRef,
  getCompact,
  initialWidth = DETAIL_WIDTH_DEFAULT,
  minWidth = DETAIL_WIDTH_MIN,
  maxWidth = DETAIL_WIDTH_MAX,
  step = 16,
}: {
  readonly profiler?: ShellProfiler;
  readonly shellRef: RefObject<HTMLElement | null>;
  readonly separatorRef: RefObject<HTMLElement | null>;
  readonly getCompact: () => boolean;
  readonly initialWidth?: number;
  readonly minWidth?: number;
  readonly maxWidth?: number;
  readonly step?: number;
}) {
  let width = initialWidth;
  let activeDrag:
    | {
        readonly interaction: ShellInteraction | undefined;
        readonly cleanup: () => void;
      }
    | undefined;

  function applyWidth(candidate: number) {
    const containerWidth = shellRef.current?.getBoundingClientRect().width ?? 0;
    width = clampDetailWidth(candidate, containerWidth, minWidth, maxWidth);
    shellRef.current?.style.setProperty("--detail-width", `${width}px`);
    separatorRef.current?.setAttribute("aria-valuenow", String(width));
    return width;
  }

  return {
    currentWidth: () => width,
    onPointerDown(event: {
      readonly button: number;
      readonly clientX: number;
      preventDefault(): void;
    }) {
      if (getCompact() || event.button !== 0) return;
      event.preventDefault();
      activeDrag?.cleanup();
      activeDrag?.interaction?.end("superseded");
      const startX = event.clientX;
      const startWidth = width;
      const interaction = profiler?.startInteraction(
        layoutInteraction.moveDivider,
        { mode: "full", input_kind: "pointer" },
      );
      const onMove = (move: { readonly clientX: number }) => {
        applyWidth(startWidth + (startX - move.clientX));
      };
      const cleanup = () => {
        if (typeof window !== "undefined") {
          window.removeEventListener("pointermove", onMove as never);
          window.removeEventListener("pointerup", onUp as never);
          window.removeEventListener("pointercancel", onCancel as never);
        }
      };
      const onUp = (up: { readonly clientX: number }) => {
        cleanup();
        activeDrag = undefined;
        applyWidth(startWidth + (startX - up.clientX));
        shellRef.current?.getBoundingClientRect();
        commitLayout(interaction, "completed");
      };
      const onCancel = () => {
        cleanup();
        activeDrag = undefined;
        interaction?.end("superseded");
      };
      activeDrag = { interaction, cleanup };
      if (typeof window !== "undefined") {
        window.addEventListener("pointermove", onMove as never);
        window.addEventListener("pointerup", onUp as never);
        window.addEventListener("pointercancel", onCancel as never);
      }
    },
    onKeyDown(event: { readonly key: string; preventDefault(): void }) {
      if (getCompact()) return;
      let target: number | undefined;
      if (event.key === "ArrowLeft") target = width + step;
      else if (event.key === "ArrowRight") target = width - step;
      else if (event.key === "Home") target = minWidth;
      else if (event.key === "End") target = maxWidth;
      if (target === undefined) return;
      event.preventDefault();
      const interaction = profiler?.startInteraction(
        layoutInteraction.moveDivider,
        { mode: "full", input_kind: "keyboard" },
      );
      applyWidth(target);
      shellRef.current?.getBoundingClientRect();
      commitLayout(interaction, "completed");
    },
    dispose() {
      if (!activeDrag) return;
      activeDrag.cleanup();
      activeDrag.interaction?.end("superseded");
      activeDrag = undefined;
    },
  };
}

export function useDetailDivider({
  profiler,
  shellRef,
  compact,
}: {
  readonly profiler?: ShellProfiler;
  readonly shellRef: RefObject<HTMLDivElement | null>;
  readonly compact: boolean;
}) {
  const separatorRef = useRef<HTMLHRElement>(null);
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const controllerRef =
    useRef<ReturnType<typeof createDividerController>>(null);
  if (!controllerRef.current) {
    controllerRef.current = createDividerController({
      profiler,
      shellRef,
      separatorRef,
      getCompact: () => compactRef.current,
    });
  }

  useEffect(() => {
    const preservedWidth =
      controllerRef.current?.currentWidth() ?? DETAIL_WIDTH_DEFAULT;
    controllerRef.current?.dispose();
    controllerRef.current = createDividerController({
      profiler,
      shellRef,
      separatorRef,
      getCompact: () => compactRef.current,
      initialWidth: preservedWidth,
    });
    return () => controllerRef.current?.dispose();
  }, [profiler, shellRef]);

  return {
    separatorRef,
    currentWidth: () =>
      controllerRef.current?.currentWidth() ?? DETAIL_WIDTH_DEFAULT,
    onPointerDown: (event: ReactPointerEvent<HTMLHRElement>) =>
      controllerRef.current?.onPointerDown(event),
    onKeyDown: (event: ReactKeyboardEvent<HTMLHRElement>) =>
      controllerRef.current?.onKeyDown(event),
  };
}

export function toggleCollapsedGroup(
  collapsed: ReadonlySet<string>,
  name: string,
): ReadonlySet<string> {
  const next = new Set(collapsed);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  return next;
}
