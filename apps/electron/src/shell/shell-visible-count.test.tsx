import { expect, it } from "@effect/vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";
import type { VisibleCountStore } from "./visible-count.ts";

let stateSetCalls = 0;
const stateSlots: unknown[] = [];
let stateCursor = 0;
const refSlots: Array<{ current: unknown }> = [];
let refCursor = 0;
let wideStore: VisibleCountStore | undefined;

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const idx = stateCursor++;
      if (!(idx in stateSlots)) {
        stateSlots[idx] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      }
      return [
        stateSlots[idx],
        (next: unknown) => {
          stateSetCalls += 1;
          stateSlots[idx] =
            typeof next === "function"
              ? (next as (prev: unknown) => unknown)(stateSlots[idx])
              : next;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const idx = refCursor++;
      refSlots[idx] ??= { current: initial };
      return refSlots[idx];
    },
    useLayoutEffect: () => undefined,
    useEffect: () => undefined,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
      getSnapshot(),
  };
});

vi.mock("@ui-sdk/react/button", () => ({
  Button: ({ children }: { children?: ReactNode }) => (
    <button type="button">{children}</button>
  ),
}));

vi.mock("./appearance.tsx", () => ({
  AppearanceSettings: () => <div />,
}));

vi.mock("./layout-interactions.ts", () => ({
  useDetailDivider: () => ({
    separatorRef: { current: null },
    currentWidth: () => 360,
    onPointerDown: () => undefined,
    onKeyDown: () => undefined,
  }),
  useViewportFrameInteractions: () => undefined,
}));

vi.mock("./navigation.tsx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./navigation.tsx")>();
  return {
    ...actual,
    Sidebar: () => <nav />,
    CompactNavigation: ({
      visibleCountStore,
    }: {
      visibleCountStore?: VisibleCountStore;
    }) => {
      wideStore = visibleCountStore;
      return <div />;
    },
  };
});

const { Shell } = await import("./shell.tsx");

it("updates visibleCount without triggering any Shell useState setters", () => {
  stateSetCalls = 0;
  stateSlots.length = 0;
  stateCursor = 0;
  refSlots.length = 0;
  refCursor = 0;
  wideStore = undefined;

  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const previousMatchMedia = globalThis.matchMedia;
  globalThis.document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Document;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  } as unknown as typeof globalThis & Window;
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;

  try {
    let planningCalls = 0;
    let publishCount: ((count: number | undefined) => void) | undefined;

    renderToStaticMarkup(
      <Shell
        setCompact={async () => {}}
        counts={{ all: 480, today: 0, overdue: 0, scheduled: 0, inbox: 0 }}
        planning={(_view, _compact, _obs, _project, setVisibleCount) => {
          planningCalls += 1;
          publishCount = setVisibleCount;
          return { list: <div /> };
        }}
      />,
    );

    expect(planningCalls).toBe(1);
    expect(publishCount).toBeDefined();

    publishCount?.(480);
    publishCount?.(120);

    expect(stateSetCalls).toBe(0);
    expect(planningCalls).toBe(1);

    const stores = stateSlots.filter(
      (slot): slot is VisibleCountStore =>
        typeof slot === "object" &&
        slot !== null &&
        "subscribe" in slot &&
        "get" in slot &&
        "set" in slot,
    );
    expect(stores).toHaveLength(1);
    expect(stores[0]?.get()).toBe(120);
    expect(wideStore).toBeUndefined();
  } finally {
    globalThis.document = previousDocument;
    globalThis.window = previousWindow;
    globalThis.matchMedia = previousMatchMedia;
  }
});
