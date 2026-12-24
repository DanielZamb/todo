import { useSyncExternalStore } from "react";

/**
 * Where the Search field is drawn (M9 2911e321). The Compact editor covers the list, so its bar offers a place; the field keeps its
 * words, chips and results in `TaskSearch` and only its drawing moves. A store, not state, so an editor that opens redraws the field
 * and nothing else.
 */
export type SearchSlot = {
  readonly place: (element: HTMLElement | null) => void;
  readonly current: () => HTMLElement | null;
  readonly subscribe: (listen: () => void) => () => void;
};

export function createSearchSlot(): SearchSlot {
  let slot: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  return {
    place: (element) => {
      if (element === slot) return;
      slot = element;
      for (const listen of listeners) listen();
    },
    current: () => slot,
    subscribe: (listen) => {
      listeners.add(listen);
      return () => {
        listeners.delete(listen);
      };
    },
  };
}

const nowhere = createSearchSlot();

export function useSearchSlot(slot: SearchSlot = nowhere): HTMLElement | null {
  return useSyncExternalStore(slot.subscribe, slot.current, () => null);
}
