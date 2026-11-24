import { expect, it } from "@effect/vitest";
import { createClientProfiler } from "@todo/client-core";
import { type DiagnosticEvent, DiagnosticRunId } from "@todo/profiler";
import {
  flushGraphReceipts,
  graphInteraction,
  type PendingGraphReceipt,
  startGraphInteraction,
  supersedeGraphReceipts,
  viewportInteractionKind,
} from "./graph-interactions.ts";

function makeProfiler() {
  const events: DiagnosticEvent[] = [];
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  const profiler = createClientProfiler({
    run: {
      run_id: DiagnosticRunId.make("00000000-0000-4000-8000-000000000001"),
      process_role: "electron.renderer",
      build_id: "dev",
      contract_id: "unknown",
      mode: "full",
      input_kind: "unknown",
      workload: "unknown",
    },
    observe: (event) => events.push(event),
  });
  return { profiler, events };
}

it("registers and emits all ten I23 subtypes through the profiler", () => {
  expect(Object.values(graphInteraction)).toEqual([
    { inventory_id: "I23", subtype: "showDependencyDiagram" },
    { inventory_id: "I23", subtype: "graphSelect" },
    { inventory_id: "I23", subtype: "graphMenu" },
    { inventory_id: "I23", subtype: "graphExpand" },
    { inventory_id: "I23", subtype: "graphGroup" },
    { inventory_id: "I23", subtype: "graphPan" },
    { inventory_id: "I23", subtype: "graphZoom" },
    { inventory_id: "I23", subtype: "graphReset" },
    { inventory_id: "I23", subtype: "retryGraph" },
    { inventory_id: "I23", subtype: "closeGraph" },
  ]);
  const { profiler, events } = makeProfiler();
  for (const key of Object.keys(graphInteraction) as Array<
    keyof typeof graphInteraction
  >) {
    const interaction = startGraphInteraction(profiler, key);
    expect(interaction).toBeDefined();
    interaction?.end("superseded");
  }
  const subtypes = events
    .filter((e) => e.name === "ui.input.observed")
    .map((e) => e.category.subtype);
  expect(subtypes).toEqual([
    "showDependencyDiagram",
    "graphSelect",
    "graphMenu",
    "graphExpand",
    "graphGroup",
    "graphPan",
    "graphZoom",
    "graphReset",
    "retryGraph",
    "closeGraph",
  ]);
});

it("classifies viewport changes into pan, zoom, or ignored programmatic reasons", () => {
  expect(viewportInteractionKind("imperative")).toBeUndefined();
  expect(viewportInteractionKind("focus-in")).toBeUndefined();
  expect(viewportInteractionKind("drag")).toBe("pan");
  expect(viewportInteractionKind("find-in-page")).toBe("pan");
  expect(viewportInteractionKind("pinch")).toBe("zoom");
  expect(viewportInteractionKind("zoom-key")).toBe("zoom");
  expect(
    viewportInteractionKind("wheel", {
      ctrlKey: false,
      metaKey: false,
    } as unknown as Event),
  ).toBe("pan");
  expect(
    viewportInteractionKind("wheel", {
      ctrlKey: true,
      metaKey: false,
    } as unknown as Event),
  ).toBe("zoom");
  expect(
    viewportInteractionKind("wheel", {
      ctrlKey: false,
      metaKey: true,
    } as unknown as Event),
  ).toBe("zoom");
});

it("commits queued receipts after reading bounding rect and supersedes unmounted receipts", () => {
  const { profiler, events } = makeProfiler();
  const completed = startGraphInteraction(profiler, "pan");
  const queue: PendingGraphReceipt[] = completed
    ? [{ interaction: completed, outcome: "completed" }]
    : [];
  let measured = 0;
  flushGraphReceipts(
    {
      getBoundingClientRect() {
        measured += 1;
        return {} as DOMRect;
      },
    } as HTMLElement,
    queue,
  );
  expect(measured).toBe(1);
  expect(queue).toHaveLength(0);
  expect(
    events.some(
      (e) =>
        e.name === "ui.result.committed" &&
        e.category.subtype === "graphPan" &&
        e.render_stage === "layout_complete",
    ),
  ).toBe(true);

  const pending = startGraphInteraction(profiler, "zoom");
  const left: PendingGraphReceipt[] = pending
    ? [{ interaction: pending, outcome: "completed" }]
    : [];
  supersedeGraphReceipts(left);
  expect(left).toHaveLength(0);
  expect(
    events.some(
      (e) =>
        e.name === "ui.action.ended" &&
        e.category.subtype === "graphZoom" &&
        e.outcome === "superseded",
    ),
  ).toBe(true);
});
