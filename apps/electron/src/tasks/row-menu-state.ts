import type { Task } from "./commands.ts";

export const ROW_MENU_TRIGGER_ATTR = "data-row-menu-trigger";

export type RowMenuFocus = "first" | "last" | "popup";

export type RowMenuController = {
  isOpen(): boolean;
  open(options?: {
    payload?: Task;
    anchor?: HTMLElement;
    focus?: RowMenuFocus;
    reason?: "trigger-press" | "imperative";
    event?: Event;
  }): unknown;
  close(options?: {
    reason?: "trigger-press" | "escape-key" | "imperative";
    event?: Event;
  }): boolean;
};

type EventHost = {
  addEventListener(
    type: string,
    listener: EventListener,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListener,
    options?: boolean | EventListenerOptions,
  ): void;
};

type TriggerElementLike = HTMLButtonElement & {
  ownerDocument?: { defaultView?: EventHost | null } | null;
};

function eventHostFor(trigger: HTMLButtonElement): EventHost | undefined {
  const docHost = (trigger as TriggerElementLike).ownerDocument?.defaultView;
  if (docHost && typeof docHost.addEventListener === "function") return docHost;
  const win = (globalThis as { window?: EventHost }).window;
  if (win && typeof win.addEventListener === "function") return win;
  return undefined;
}

function closestTrigger(event: Event | undefined): HTMLButtonElement | null {
  if (!event) return null;
  const raw =
    typeof event.composedPath === "function"
      ? event.composedPath()[0]
      : event.target;
  if (!raw || typeof (raw as { closest?: unknown }).closest !== "function")
    return null;
  return (
    raw as unknown as { closest(selector: string): HTMLButtonElement | null }
  ).closest(`[${ROW_MENU_TRIGGER_ATTR}]`);
}

export function createRowMenuCoordinator({
  menu,
  taskById,
  onActiveChange,
}: {
  menu: RowMenuController;
  taskById: (id: Task["id"]) => Task | undefined;
  onActiveChange: (id: Task["id"] | undefined) => void;
}) {
  let active: { task: Task; trigger: HTMLButtonElement } | null = null;
  // Kept across close so MenuContent finalFocus() can restore focus to the closing trigger after Escape or item-press.
  let lastTrigger: HTMLButtonElement | null = null;
  let suppressedTriggerId: Task["id"] | null = null;
  let suppressGen = 0;
  let cleanupSuppression: (() => void) | undefined;
  let switchGen = 0;

  function clearSuppression(gen?: number) {
    if (gen !== undefined && gen !== suppressGen) return;
    cleanupSuppression?.();
    cleanupSuppression = undefined;
    suppressedTriggerId = null;
  }

  function armSuppression(
    id: Task["id"],
    event: Event | undefined,
    trigger: HTMLButtonElement,
  ) {
    clearSuppression();
    suppressedTriggerId = id;
    const gen = ++suppressGen;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearLater = () => {
      timer = setTimeout(() => clearSuppression(gen), 0);
    };
    const host = eventHostFor(trigger);
    if (event?.type === "pointerdown" && host) {
      const onRelease = () => {
        off();
        clearLater();
      };
      const off = () => {
        host.removeEventListener("pointerup", onRelease, true);
        host.removeEventListener("pointercancel", onRelease, true);
      };
      host.addEventListener("pointerup", onRelease, true);
      host.addEventListener("pointercancel", onRelease, true);
      cleanupSuppression = () => {
        off();
        if (timer !== undefined) clearTimeout(timer);
      };
      return;
    }
    clearLater();
    cleanupSuppression = () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }

  function openRow(
    task: Task,
    trigger: HTMLButtonElement,
    focus: RowMenuFocus,
    event: Event | undefined,
  ) {
    switchGen++;
    active = { task, trigger };
    lastTrigger = trigger;
    onActiveChange(task.id);
    menu.open({
      payload: task,
      anchor: trigger,
      focus,
      reason: "trigger-press",
      event,
    });
  }

  function onTriggerClick(
    task: Task,
    trigger: HTMLButtonElement,
    event: Event,
  ) {
    if (suppressedTriggerId === task.id) {
      clearSuppression();
      return;
    }
    clearSuppression();
    if (active?.task.id === task.id && menu.isOpen()) {
      menu.close({ reason: "trigger-press", event });
      return;
    }
    if (active !== null && active.task.id !== task.id && menu.isOpen()) {
      menu.close({ reason: "trigger-press", event });
      openRow(task, trigger, "first", event);
      return;
    }
    openRow(task, trigger, "first", event);
  }

  function onTriggerKeyDown(
    task: Task,
    trigger: HTMLButtonElement,
    input: { key: string; preventDefault(): void; event?: Event },
  ) {
    if (input.key !== "ArrowDown" && input.key !== "ArrowUp") return;
    input.preventDefault();
    clearSuppression();
    const focus: RowMenuFocus = input.key === "ArrowUp" ? "last" : "first";
    if (active !== null && active.task.id !== task.id && menu.isOpen()) {
      menu.close({ reason: "trigger-press", event: input.event });
    }
    openRow(task, trigger, focus, input.event);
  }

  function onOpenChange(
    open: boolean,
    details: { reason?: string; event?: Event },
  ) {
    if (open) return;
    const previousId = active?.task.id;
    active = null;
    onActiveChange(undefined);
    if (details.reason !== "outside-press" || !details.event) return;
    const trigger = closestTrigger(details.event);
    const hitId = trigger?.getAttribute(ROW_MENU_TRIGGER_ATTR) as
      | Task["id"]
      | null
      | undefined;
    if (!trigger || !hitId) return;
    armSuppression(hitId, details.event, trigger);
    if (hitId === previousId) return;
    const nextTask = taskById(hitId);
    if (!nextTask) return;
    const gen = ++switchGen;
    queueMicrotask(() => {
      if (switchGen === gen && trigger.isConnected) {
        openRow(nextTask, trigger, "first", details.event);
      }
    });
  }

  function finalFocus() {
    return lastTrigger?.isConnected ? lastTrigger : null;
  }

  function dispose() {
    switchGen++;
    clearSuppression();
  }

  return {
    onTriggerClick,
    onTriggerKeyDown,
    onOpenChange,
    finalFocus,
    dispose,
  };
}
