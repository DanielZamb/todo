import type { ComponentType, ReactElement, ReactNode } from "react";

// Runs a component with its hooks in a test that has no DOM. A test file mocks "react" with `hookedReact`, and this file
// must not load "react" itself, or that mock would wait for its own result.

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

/** Whether a component is drawn by `mountTree` now, and not by React. */
export const drawsHooks = () => activeHarness !== null;

const isValidElement = (node: unknown): node is ReactElement =>
  typeof node === "object" &&
  node !== null &&
  "$$typeof" in node &&
  "props" in node;

/** React whose hooks belong to the tree that `mountTree` draws, and to React itself everywhere else. */
export function hookedReact(actual: typeof import("react")) {
  const delegate = {
    id: actual.useId,
    state: actual.useState,
    reducer: actual.useReducer,
    ref: actual.useRef,
    callback: actual.useCallback,
    memo: actual.useMemo,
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
    useMemo: (create: () => unknown, deps: readonly unknown[]) => {
      if (!activeHarness) return delegate.memo(create, deps);
      const h = activeHarness;
      const idx = h.callbackIdx++;
      const existing = h.instance.callbacks[idx];
      if (existing && sameDeps(existing.deps, deps)) return existing.fn;
      const value = create();
      h.instance.callbacks[idx] = { fn: value, deps };
      return value;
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
}

export type MountedProps = Record<string, unknown> & {
  readonly onClick?: (...args: unknown[]) => unknown;
  readonly onChange?: (...args: unknown[]) => unknown;
  readonly onPressedChange?: (...args: unknown[]) => unknown;
  readonly onOpenChange?: (...args: unknown[]) => unknown;
  readonly onSubmit?: (...args: unknown[]) => unknown;
  readonly children?: ReactNode;
};

export function mountTree<Props extends Record<string, unknown>>(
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
