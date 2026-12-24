import type { DependencyGraph } from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";

type Id = Task["id"];
type Report = DependencyGraph["report"];
type Node = Report["nodes"][number];

export const countTasks = (count: number) =>
  `${count} Task${count === 1 ? "" : "s"}`;

export type NodeSignal = "done" | "cancelled" | "blocked" | "ready";

/** What a Task's state reads from: one Task's graph and the whole Profile's both have it. */
type Signalled = Pick<Node, "task" | "ready" | "blocked">;

/** Derives visual node state from Task status and dependency readiness. */
export const nodeSignal = (node: Signalled): NodeSignal | undefined =>
  node.task.status === "done" || node.task.status === "cancelled"
    ? node.task.status
    : node.blocked
      ? "blocked"
      : node.ready
        ? "ready"
        : undefined;

/** Accessible button label combining title, priority, optional Energy, and state signal. */
export const nodeName = (node: Node) =>
  [
    node.task.title,
    node.task.priority,
    node.task.energy ? `Energy ${node.task.energy}` : undefined,
    nodeSignal(node),
  ]
    .filter(Boolean)
    .join(", ");

/** Status text shown in the selected Task preview card. */
export const previewStatus = (node: Signalled) =>
  node.task.status !== "open"
    ? node.task.status
    : node.blocked
      ? "Blocked"
      : node.ready
        ? "Ready"
        : "Open";

export const shapeLabel = (report: Report) =>
  report.shape === "tree"
    ? `${report.orientation} tree`
    : report.shape === "single"
      ? "Single Task"
      : report.shape === "chain"
        ? "Chain"
        : "DAG";

/** Describes how a previewed node relates to the current root Task. */
export function relation(report: Report, root: Id, id: Id) {
  if (id === root) return "This Task";
  const waits = (dependent: Id, blocker: Id) =>
    report.edges.some(
      (edge) => edge.dependent_id === dependent && edge.blocker_id === blocker,
    );
  if (waits(root, id)) return "This Task waits on it";
  if (waits(id, root)) return "It waits on this Task";
  if (report.ancestors.includes(id)) return "Further up the chain";
  if (report.descendants.includes(id)) return "Further down the chain";
  return "In this graph";
}

export type Chip = {
  readonly kind: "state" | "waiting" | "unblocks" | "energy" | "shape";
  readonly label: string;
  readonly count?: number;
  readonly title: string;
  readonly steps?: number;
  readonly tone:
    | "blocked"
    | "primary"
    | "waiting"
    | "unblocks"
    | "energy"
    | "quiet";
};

/** Builds header summary chips for the root Task in the graph report. */
export function chips(report: Report): readonly Chip[] {
  const root = report.nodes.find((node) => node.task.id === report.task_id);
  if (!root) return [];
  const { energy, unweighted } = root.remaining_energy;
  return [
    {
      kind: "state",
      label: root.blocked ? "Blocked" : root.ready ? "Ready" : "Free",
      title: root.blocked
        ? "Open Tasks block this one"
        : "Nothing open blocks this Task",
      tone: root.blocked ? "blocked" : "primary",
    },
    {
      kind: "waiting",
      label: "waiting on",
      count: root.in_degree,
      title: "Tasks this one waits on",
      tone: "waiting",
    },
    {
      kind: "unblocks",
      label: "unblocks",
      count: root.out_degree,
      title: "Tasks that wait on this one",
      tone: root.out_degree > 0 ? "unblocks" : "quiet",
    },
    {
      kind: "energy",
      label: `Energy left${unweighted > 0 ? ` · ${unweighted} unweighted` : ""}`,
      count: energy,
      title: "Energy left in this Task and everything it waits on",
      steps: Math.ceil(Math.min(25, energy) / 5),
      tone: "energy",
    },
    {
      kind: "shape",
      label: shapeLabel(report),
      title: "The shape of these Dependencies",
      tone: "quiet",
    },
  ];
}

/** Longest chain heading and Energy caption when the chain includes more than the root. */
export function chainSummary(
  report: Report,
  chain: readonly Id[],
): { readonly heading: string; readonly caption: string } | undefined {
  if (chain.length < 2) return undefined;
  const energy = chain.reduce(
    (total, id) =>
      total +
      (report.nodes.find((node) => node.task.id === id)?.task.energy ?? 1),
    0,
  );
  return {
    heading: `Longest chain · ${chain.length}`,
    caption: `${energy} Energy from the first Task to the last. Highlighted in purple.`,
  };
}

export type PanelList = {
  readonly key:
    | "lightest-next"
    | "depends-on"
    | "blocks"
    | "starts-at"
    | "ends-at"
    | "ancestors"
    | "descendants";
  readonly title: string;
  readonly caption?: string;
  readonly ids: readonly Id[];
};

/** Orders rail sections by user meaning: ready next steps, direct neighbours, then structural details. */
export function panelLists(report: Report): {
  readonly main: readonly PanelList[];
  readonly details: readonly PanelList[];
} {
  const root = report.task_id;
  return {
    main: [
      {
        key: "lightest-next",
        title: "What you can do now",
        caption: "Ready now, lightest Energy first.",
        ids: report.lightest_next,
      },
      {
        key: "depends-on",
        title: "Depends on",
        caption: "Finish these before this Task.",
        ids: report.edges
          .filter((edge) => edge.dependent_id === root)
          .map((edge) => edge.blocker_id),
      },
      {
        key: "blocks",
        title: "Blocks",
        caption: "These wait on this Task.",
        ids: report.edges
          .filter((edge) => edge.blocker_id === root)
          .map((edge) => edge.dependent_id),
      },
    ],
    details: [
      { key: "starts-at", title: "Starts at", ids: report.sources },
      { key: "ends-at", title: "Ends at", ids: report.sinks },
      { key: "ancestors", title: "Ancestors", ids: report.ancestors },
      { key: "descendants", title: "Descendants", ids: report.descendants },
    ],
  };
}

export type GraphFlowStory = {
  readonly stateLabel: "Closed" | "Blocked" | "Ready" | "Open";
  readonly stateTone: "closed" | "blocked" | "ready" | "quiet";
  readonly openBlockers: number;
  readonly totalBlockers: number;
  readonly unlocksCount: number;
  readonly readyNextCount: number;
  readonly blockersLabel: string;
  readonly unlocksLabel: string;
  readonly narrative: string;
};

const countWord = (count: number, singular: string, plural = `${singular}s`) =>
  `${count} ${count === 1 ? singular : plural}`;

/** Builds a blocker-to-unlock flow story and narrative sentence for the graph rail. */
export function graphFlowStory(report: Report): GraphFlowStory | undefined {
  const root = report.nodes.find((node) => node.task.id === report.task_id);
  if (!root) return undefined;
  const byId = new Map(report.nodes.map((node) => [node.task.id, node]));
  const blockers = report.edges
    .filter((edge) => edge.dependent_id === root.task.id)
    .map((edge) => byId.get(edge.blocker_id))
    .filter((node): node is Node => node !== undefined);
  const totalBlockers = blockers.length;
  const openBlockers = blockers.filter(
    (node) => node.task.status === "open" || node.task.status === "snoozed",
  ).length;
  const unlocksCount = report.edges.filter(
    (edge) => edge.blocker_id === root.task.id,
  ).length;
  const readyNextCount = report.lightest_next.length;
  const closed =
    root.task.status === "done" || root.task.status === "cancelled";

  const stateLabel = closed
    ? "Closed"
    : root.blocked
      ? "Blocked"
      : root.ready
        ? "Ready"
        : "Open";
  const stateTone = closed
    ? "closed"
    : root.blocked
      ? "blocked"
      : root.ready
        ? "ready"
        : "quiet";

  let narrative: string;
  if (closed) {
    narrative =
      unlocksCount > 0
        ? `Closed (${root.task.status}); ${countWord(unlocksCount, "downstream Task")} linked.`
        : `Closed (${root.task.status}) with no downstream Tasks.`;
  } else if (root.blocked) {
    const unlockClause =
      unlocksCount > 0
        ? `; finishing it unlocks ${countTasks(unlocksCount)}.`
        : ".";
    const nextClause =
      readyNextCount > 0
        ? ` ${countWord(readyNextCount, "ready step")} can start now.`
        : "";
    narrative = `Blocked by ${countWord(openBlockers, "open Dependency", "open Dependencies")}${unlockClause}${nextClause}`;
  } else {
    const prefix = root.ready ? "Ready now" : "Open";
    if (unlocksCount > 0) {
      narrative = `${prefix} and unlocks ${countTasks(unlocksCount)}.`;
    } else if (totalBlockers > 0) {
      narrative = `${prefix}; all direct Dependencies are closed.`;
    } else {
      narrative = `${prefix} with no direct blockers or downstream Tasks.`;
    }
  }

  return {
    stateLabel,
    stateTone,
    openBlockers,
    totalBlockers,
    unlocksCount,
    readyNextCount,
    blockersLabel: `${openBlockers} open`,
    unlocksLabel: countTasks(unlocksCount),
    narrative,
  };
}

export type SectionFlowCue = {
  readonly label: string;
  readonly flow: "ready" | "upstream" | "downstream";
};

/** Returns a short directional badge for main workflow sections in the graph rail. */
export function sectionFlowCue(
  key: PanelList["key"],
): SectionFlowCue | undefined {
  switch (key) {
    case "lightest-next":
      return { label: "Start here", flow: "ready" };
    case "depends-on":
      return { label: "Upstream", flow: "upstream" };
    case "blocks":
      return { label: "Downstream", flow: "downstream" };
    default:
      return undefined;
  }
}
