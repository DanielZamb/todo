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
import type { Layout } from "./graph-layout.ts";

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

/** @ui-sdk/core primitive combining pan/zoom viewport with layout-aware roving node focus. */
export const graphCanvas = definePrimitive({
  name: "graph-canvas",
  options: {
    layout: "value",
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
