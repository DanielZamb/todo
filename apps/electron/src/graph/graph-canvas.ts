import {
  createChange,
  createController,
  createRovingFocus,
  createViewport,
  css,
  definePrimitive,
  live,
  selects,
  type Viewport,
} from "@ui-sdk/core";
import { arrowTarget, edgeTarget, isArrow } from "./graph-arrows.ts";
import { type Layout, node as nodeBox } from "./graph-layout.ts";

export type GraphCanvasHandle = {
  fit(): void;
  zoomIn(event?: Event): void;
  zoomOut(event?: Event): void;
};
export const createGraphCanvasHandle = () =>
  createController<GraphCanvasHandle>();
export type GraphCanvasController = ReturnType<typeof createGraphCanvasHandle>;

type GraphCanvasOptions = {
  layout?: Layout;
  focusId?: string;
  controller?: ReturnType<typeof createGraphCanvasHandle>;
  onFocusChange?: (id: string, event?: Event) => void;
  onActivate?: (id: string) => void;
  onContext?: (id: string, event?: Event) => void;
  onViewportChange?: (
    value: Viewport,
    details: { reason: string; event?: Event; cancel(): void },
  ) => void;
};

const padding = 48;
export const MIN_FIT_ZOOM = 0.72;

/**
 * Computes a legible anchored viewport when fitting a wide multi-rank graph
 * would shrink nodes below `MIN_FIT_ZOOM`, or returns `undefined` when pure
 * whole-graph fit stays readable.
 */
export function computeFitViewport(
  surfaceWidth: number,
  surfaceHeight: number,
  layout: Layout,
  focusId?: string,
): Viewport | undefined {
  if (
    surfaceWidth <= 0 ||
    surfaceHeight <= 0 ||
    layout.width <= 0 ||
    layout.height <= 0
  ) {
    return undefined;
  }
  const innerWidth = Math.max(1, surfaceWidth - padding * 2);
  const innerHeight = Math.max(1, surfaceHeight - padding * 2);
  const wholeZoom = Math.min(
    1,
    innerWidth / layout.width,
    innerHeight / layout.height,
  );
  if (wholeZoom >= MIN_FIT_ZOOM) return undefined;

  const zoom = MIN_FIT_ZOOM;
  const anchor = focusId
    ? layout.nodes.find((entry) => entry.id === focusId)
    : undefined;
  const centerX = anchor ? anchor.x + nodeBox.width / 2 : layout.width / 2;
  const centerY = anchor ? anchor.y + nodeBox.height / 2 : layout.height / 2;
  const scaledWidth = layout.width * zoom;
  const scaledHeight = layout.height * zoom;
  const x =
    scaledWidth + padding * 2 <= surfaceWidth
      ? (surfaceWidth - scaledWidth) / 2
      : surfaceWidth / 2 - centerX * zoom;
  const y =
    scaledHeight + padding * 2 <= surfaceHeight
      ? (surfaceHeight - scaledHeight) / 2
      : surfaceHeight / 2 - centerY * zoom;
  return { x, y, zoom };
}

/** @ui-sdk/core primitive combining pan/zoom viewport with layout-aware roving node focus. */
export const graphCanvas = definePrimitive({
  name: "graph-canvas",
  options: {
    layout: "value",
    focusId: "value",
    controller: "value",
    onFocusChange: "callback",
    onActivate: "callback",
    onContext: "callback",
    onViewportChange: "callback",
  },
  state: (_options: GraphCanvasOptions) => ({
    viewport: { x: 0, y: 0, zoom: 1 } as Viewport,
    focused: null as string | null,
  }),
  live: ["viewport"],
  api: (context) => {
    const change = createChange(context);
    const viewport = createViewport(context, {
      key: "viewport",
      surface: () => context.element("root"),
      set: (value, details) => change("viewport", value, details),
      minZoom: () => 0.2,
      maxZoom: () => 2,
    });
    const roving = createRovingFocus(context, {
      slot: "node",
      key: "focused",
      move: (event, { from }) => {
        const layout = context.options().layout;
        if (!layout || event.altKey || event.ctrlKey || event.metaKey)
          return undefined;
        if (isArrow(event.key))
          return arrowTarget(layout, from.key as never, event.key);
        if (event.key === "Home" || event.key === "End")
          return edgeTarget(layout, event.key);
        return undefined;
      },
    });
    return {
      viewport,
      roving,
      fit() {
        const layout = context.options().layout;
        if (!layout) return;
        const rect = context.element("root")?.getBoundingClientRect();
        const anchored = rect
          ? computeFitViewport(
              rect.width,
              rect.height,
              layout,
              context.options().focusId,
            )
          : undefined;
        if (anchored) {
          viewport.setViewport(anchored, { reason: "imperative" });
          return;
        }
        viewport.fit(
          { left: 0, top: 0, right: layout.width, bottom: layout.height },
          { padding, maxZoom: 1 },
          { reason: "imperative" },
        );
      },
      zoomIn(event?: Event) {
        viewport.zoomBy(
          1.2,
          undefined,
          event === undefined
            ? { reason: "zoom-key" }
            : { reason: "zoom-key", event },
        );
      },
      zoomOut(event?: Event) {
        viewport.zoomBy(
          1 / 1.2,
          undefined,
          event === undefined
            ? { reason: "zoom-key" }
            : { reason: "zoom-key", event },
        );
      },
      select(id: string, event?: Event) {
        context.options().onFocusChange?.(id, event);
      },
      focused(id: string, el: HTMLElement, event: Event) {
        viewport.reveal(
          viewport.rectOf(el),
          { padding: 32 },
          {
            reason: "focus-in",
            event,
          },
        );
        context.options().onFocusChange?.(id, event);
      },
      nodeKeydown(event: KeyboardEvent, el: HTMLElement, id: string) {
        if (
          event.key === "Enter" &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          event.preventDefault();
          context.options().onActivate?.(id);
          return;
        }
        roving.keydown(event, el);
      },
      activate(id: string) {
        context.options().onActivate?.(id);
      },
      contextOn(id: string, event?: Event) {
        context.options().onContext?.(id, event);
      },
    };
  },
  slots: (slot) => ({
    root: slot({
      role: "group",
      attrs: () => ({
        tabindex: "-1",
        style: css({
          position: "relative",
          overflow: "clip",
          "touch-action": "none",
        }),
      }),
      on: {
        wheel: (event, { api: { viewport } }) => viewport.wheel(event),
        pointerdown: (event, { api: { viewport } }) => {
          if (!(event.target as Element).closest("button"))
            viewport.pointerdown(event);
        },
        keydown: (event, { api: { viewport } }) => {
          viewport.keydown(event);
        },
      },
    }),
    world: slot({
      attrs: () => ({
        style: css({ position: "absolute", left: "0", top: "0" }),
      }),
      live: live((state, { api: { viewport } }) => ({
        style: viewport.style(state),
      })),
    }),
    node: slot<{ value: string }>({
      props: { value: "string" },
      role: "button",
      focus: "roving",
      press: ({ api: { select }, key }, event) => select(key, event),
      selects: selects({ focused: ({ key }) => [key, null] }),
      attrs: (state, part) => {
        const { roving } = part.api;
        return { tabindex: roving.tabIndex(state, part) };
      },
      on: {
        keydown: (event, { el, api: { nodeKeydown }, key }) => {
          if (el) nodeKeydown(event, el, key);
        },
        dblclick: (_event, { api: { activate }, key }) => activate(key),
        contextmenu: (event, { api: { contextOn }, key }) => {
          event.preventDefault();
          contextOn(key, event);
        },
        focus: (event, { el, api: { focused }, key }) => {
          if (el) focused(key, el, event);
        },
      },
      bind: (el, part) => {
        const { roving } = part.api;
        return roving.bind(el, part);
      },
    }),
  }),
});
