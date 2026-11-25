import { useSyncExternalStore } from "react";

export type VisibleCountStore = {
  readonly get: () => number | undefined;
  readonly set: (next: number | undefined) => void;
  readonly subscribe: (listener: () => void) => () => void;
};

/** Leaf-subscribed count store so query result counts update without re-rendering the whole Shell. */
export function createVisibleCountStore(initial?: number): VisibleCountStore {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(value, next)) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useVisibleCount(
  store: VisibleCountStore | undefined,
  fallback?: number,
): number | undefined {
  return useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    () => (store ? store.get() : fallback),
    () => (store ? store.get() : fallback),
  );
}

const noopSubscribe = () => () => {};
