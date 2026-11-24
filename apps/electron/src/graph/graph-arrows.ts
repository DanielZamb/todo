import { nearestInDirection } from "@ui-sdk/core";
import type { Task } from "../tasks/commands.ts";
import { type Layout, rectOf } from "./graph-layout.ts";

type Id = Task["id"];

const direction = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
} as const;
export type Arrow = keyof typeof direction;
export const isArrow = (key: string): key is Arrow => key in direction;

/** Picks the next graph node in an arrow direction using static layout boxes. */
export function arrowTarget(
  graph: Layout,
  from: Id,
  key: Arrow,
): Id | undefined {
  const origin = graph.nodes.find((placed) => placed.id === from);
  if (!origin) return undefined;
  return nearestInDirection(
    rectOf(origin),
    graph.nodes
      .filter((placed) =>
        key === "ArrowLeft"
          ? placed.column < origin.column
          : key === "ArrowRight"
            ? placed.column > origin.column
            : placed.column === origin.column,
      )
      .map((placed) => ({ key: placed.id, rect: rectOf(placed) })),
    direction[key],
  ) as Id | undefined;
}

/** Picks the first or last node in the layout for Home and End. */
export const edgeTarget = (
  graph: Layout,
  key: "Home" | "End",
): Id | undefined => (key === "Home" ? graph.nodes[0] : graph.nodes.at(-1))?.id;
