import { expect, it } from "@effect/vitest";
import type { Task } from "./commands.ts";
import {
  createRowMenuCoordinator,
  ROW_MENU_TRIGGER_ATTR,
  type RowMenuController,
  type RowMenuFocus,
} from "./row-menu-state.ts";
import { fixtureTask } from "./task-fixture.ts";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const microtask = () => new Promise<void>((resolve) => queueMicrotask(resolve));

function createDomHarness() {
  const windowTarget = new EventTarget();
  let focused: unknown = { id: "body" };
  let isOpen = false;
  const calls: Array<
    | { kind: "open"; payload?: Task; anchor?: unknown; focus?: RowMenuFocus }
    | { kind: "close"; reason?: string }
  > = [];
  const activeHistory: Array<Task["id"] | undefined> = [];
  const taskA = fixtureTask({
    id: "task-a" as Task["id"],
    title: "Row A",
  });
  const taskB = fixtureTask({
    id: "task-b" as Task["id"],
    title: "Row B",
  });
  const byId = new Map<Task["id"], Task>([
    [taskA.id, taskA],
    [taskB.id, taskB],
  ]);

  let coordinator!: ReturnType<typeof createRowMenuCoordinator>;
  const menu: RowMenuController = {
    isOpen: () => isOpen,
    open(options) {
      isOpen = true;
      focused = { id: `menu-item-${options?.focus ?? "first"}` };
      calls.push({
        kind: "open",
        payload: options?.payload,
        anchor: options?.anchor,
        focus: options?.focus,
      });
    },
    close(options) {
      if (!isOpen) return false;
      isOpen = false;
      calls.push({ kind: "close", reason: options?.reason });
      coordinator.onOpenChange(false, {
        reason: options?.reason,
        event: options?.event,
      });
      return true;
    },
  };

  coordinator = createRowMenuCoordinator({
    menu,
    taskById: (id) => byId.get(id),
    onActiveChange: (id) => activeHistory.push(id),
  });

  function makeTrigger(task: Task) {
    let connected = true;
    const target = new EventTarget();
    const button = Object.assign(target, {
      isConnected: true,
      ownerDocument: { defaultView: windowTarget },
      getAttribute(name: string) {
        return name === ROW_MENU_TRIGGER_ATTR ? task.id : null;
      },
      closest(selector: string) {
        return selector === `[${ROW_MENU_TRIGGER_ATTR}]` ? button : null;
      },
      focus() {
        focused = button;
      },
      setConnected(next: boolean) {
        connected = next;
        Object.defineProperty(button, "isConnected", {
          value: connected,
          configurable: true,
        });
      },
    }) as unknown as HTMLButtonElement & { setConnected(next: boolean): void };
    Object.defineProperty(button, "isConnected", {
      get: () => connected,
      configurable: true,
    });
    return button;
  }

  function makeEvent<T extends Record<string, unknown>>(
    type: string,
    target: HTMLButtonElement,
    extra: T = {} as T,
  ) {
    const event = new Event(type, { cancelable: true });
    Object.defineProperties(event, {
      target: { value: target, configurable: true },
      composedPath: { value: () => [target], configurable: true },
      ...Object.fromEntries(
        Object.entries(extra).map(([key, value]) => [
          key,
          { value, configurable: true, enumerable: true },
        ]),
      ),
    });
    return event as Event & T & { target: HTMLButtonElement };
  }

  function simulateOutsidePress(target: HTMLButtonElement) {
    const pd = makeEvent("pointerdown", target);
    windowTarget.dispatchEvent(pd);
    if (isOpen) {
      isOpen = false;
      coordinator.onOpenChange(false, { reason: "outside-press", event: pd });
    }
    return pd;
  }

  function simulatePointerUp(target: HTMLButtonElement) {
    const pu = makeEvent("pointerup", target);
    windowTarget.dispatchEvent(pu);
    return pu;
  }

  return {
    taskA,
    taskB,
    btnA: makeTrigger(taskA),
    btnB: makeTrigger(taskB),
    coordinator,
    calls,
    activeHistory,
    makeEvent,
    simulateOutsidePress,
    simulatePointerUp,
    isOpen: () => isOpen,
    getFocused: () => focused,
    forceCloseForEscape() {
      // Mirrors popup.js: onOpenChange(false) runs before returnFocus() calls finalFocus()?.focus().
      isOpen = false;
      focused = { id: "body" };
      const esc = new Event("keydown");
      coordinator.onOpenChange(false, { reason: "escape-key", event: esc });
      const target = coordinator.finalFocus();
      target?.focus();
      return target;
    },
  };
}

it("(a) opens on click with first-item focus and records active row and finalFocus", () => {
  const dom = createDomHarness();
  dom.coordinator.onTriggerClick(
    dom.taskA,
    dom.btnA,
    dom.makeEvent("click", dom.btnA),
  );
  expect(dom.isOpen()).toBe(true);
  expect(dom.activeHistory.at(-1)).toBe(dom.taskA.id);
  expect(dom.calls.at(-1)).toMatchObject({
    kind: "open",
    payload: dom.taskA,
    anchor: dom.btnA,
    focus: "first",
  });
  expect(dom.coordinator.finalFocus()).toBe(dom.btnA);
  dom.coordinator.dispose();
});

it("(b) clicking the same open trigger closes and stays closed across outside-press pointerdown, unswallowed click, and synthetic click", async () => {
  const dom = createDomHarness();
  const { taskA, btnA, coordinator } = dom;

  // Open Row A, then click same trigger under modal="pointer" (swallowed click).
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  dom.simulateOutsidePress(btnA);
  expect(dom.isOpen()).toBe(false);
  expect(dom.activeHistory.at(-1)).toBeUndefined();
  dom.simulatePointerUp(btnA);
  await tick();
  expect(dom.isOpen()).toBe(false);

  // Subsequent normal click reopens cleanly.
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  expect(dom.isOpen()).toBe(true);

  // Open -> outside-press pointerdown + synchronous unswallowed click on same trigger stays closed.
  dom.simulateOutsidePress(btnA);
  dom.simulatePointerUp(btnA);
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  expect(dom.isOpen()).toBe(false);
  await tick();
  expect(dom.isOpen()).toBe(false);

  // Synthetic click without prior pointerdown closes cleanly while open.
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  expect(dom.isOpen()).toBe(true);
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  expect(dom.isOpen()).toBe(false);
  coordinator.dispose();
});

it("(c) clicking Row B trigger while Row A is open switches cleanly to Row B", async () => {
  const dom = createDomHarness();
  const { taskA, taskB, btnA, btnB, coordinator } = dom;

  // Case 1: modal="pointer" outside-press + swallowed click on Row B.
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  dom.simulateOutsidePress(btnB);
  await microtask();
  expect(dom.isOpen()).toBe(true);
  expect(dom.activeHistory.at(-1)).toBe(taskB.id);
  expect(dom.calls.at(-1)).toMatchObject({
    kind: "open",
    payload: taskB,
    anchor: btnB,
    focus: "first",
  });
  dom.simulatePointerUp(btnB);
  await tick();
  expect(dom.isOpen()).toBe(true);

  // Case 2: pointerdown -> unswallowed click on Row B still keeps Row B open, then next click closes it.
  coordinator.onTriggerClick(taskB, btnB, dom.makeEvent("click", btnB));
  expect(dom.isOpen()).toBe(false);
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  dom.simulateOutsidePress(btnB);
  await microtask();
  dom.simulatePointerUp(btnB);
  coordinator.onTriggerClick(taskB, btnB, dom.makeEvent("click", btnB));
  expect(dom.isOpen()).toBe(true);
  expect(dom.activeHistory.at(-1)).toBe(taskB.id);

  // Case 3: direct synthetic click switches from Row B back to Row A.
  await tick();
  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  expect(dom.isOpen()).toBe(true);
  expect(dom.activeHistory.at(-1)).toBe(taskA.id);
  expect(dom.calls.at(-1)).toMatchObject({
    kind: "open",
    payload: taskA,
    anchor: btnA,
  });
  coordinator.dispose();
});

it("(d) ArrowDown opens on first item and ArrowUp opens on last item with preventDefault", () => {
  const dom = createDomHarness();
  const { taskA, taskB, btnA, btnB, coordinator } = dom;

  const down = dom.makeEvent("keydown", btnA, { key: "ArrowDown" });
  coordinator.onTriggerKeyDown(taskA, btnA, down);
  expect(down.defaultPrevented).toBe(true);
  expect(dom.calls.at(-1)).toMatchObject({
    kind: "open",
    payload: taskA,
    anchor: btnA,
    focus: "first",
  });

  const up = dom.makeEvent("keydown", btnB, { key: "ArrowUp" });
  coordinator.onTriggerKeyDown(taskB, btnB, up);
  expect(up.defaultPrevented).toBe(true);
  expect(dom.calls.at(-1)).toMatchObject({
    kind: "open",
    payload: taskB,
    anchor: btnB,
    focus: "last",
  });
  coordinator.dispose();
});

it("(e) Escape closes the menu and returns focus via finalFocus to the opening trigger rather than body", () => {
  const dom = createDomHarness();
  const { taskA, btnA, coordinator } = dom;

  coordinator.onTriggerClick(taskA, btnA, dom.makeEvent("click", btnA));
  const returned = dom.forceCloseForEscape();
  expect(dom.isOpen()).toBe(false);
  expect(returned).toBe(btnA);
  expect(dom.getFocused()).toBe(btnA);

  btnA.setConnected(false);
  expect(coordinator.finalFocus()).toBeNull();
  coordinator.dispose();
});
