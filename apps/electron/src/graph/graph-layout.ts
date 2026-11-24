import type { DependencyGraph } from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";

type Id = Task["id"];
type Report = DependencyGraph["report"];

export const node = { width: 220, height: 56, gapX: 72, gapY: 24 } as const;
const pitchY = node.height + node.gapY;
const pitchX = node.width + node.gapX;
const reach = 24;
const sweeps = 3;

export type Rect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};
export type Placed = {
  readonly id: Id;
  readonly column: number;
  readonly row: number;
  readonly x: number;
  readonly y: number;
};
export type Curve = {
  readonly blocker: Id;
  readonly dependent: Id;
  readonly path: string;
};
export type Layout = {
  readonly nodes: readonly Placed[];
  readonly curves: readonly Curve[];
  readonly width: number;
  readonly height: number;
};

/** Node bounding rectangle in canvas coordinates. */
export const rectOf = ({ x, y }: Placed): Rect => ({
  left: x,
  top: y,
  right: x + node.width,
  bottom: y + node.height,
});

/** Places visible nodes in left-to-right blocker columns with barycenter crossing reduction. */
export function layout(report: Report, ids: readonly Id[]): Layout {
  const shown = new Set(ids);
  const edges = report.edges.filter(
    (edge) => shown.has(edge.blocker_id) && shown.has(edge.dependent_id),
  );
  const blockers = new Map<Id, Id[]>();
  const dependents = new Map<Id, Id[]>();
  const link = (index: Map<Id, Id[]>, id: Id, other: Id) => {
    const list = index.get(id);
    if (list) list.push(other);
    else index.set(id, [other]);
  };
  for (const edge of edges) {
    link(blockers, edge.dependent_id, edge.blocker_id);
    link(dependents, edge.blocker_id, edge.dependent_id);
  }
  const columnOf = new Map<Id, number>();
  for (const id of ids)
    columnOf.set(
      id,
      Math.max(
        -1,
        ...(blockers.get(id) ?? []).map(
          (blocker) => columnOf.get(blocker) ?? 0,
        ),
      ) + 1,
    );
  const columns: Id[][] = [];
  for (const id of ids) {
    const column = columnOf.get(id) ?? 0;
    columns[column] = [...(columns[column] ?? []), id];
  }
  const tallest = Math.max(0, ...columns.map((column) => column.length));
  const y = new Map<Id, number>();
  const settle = (column: readonly Id[]) => {
    const top = ((tallest - column.length) * pitchY) / 2;
    column.forEach((id, row) => {
      y.set(id, top + row * pitchY);
    });
  };
  for (const column of columns) settle(column);
  const order = (column: Id[], neighbours: Map<Id, Id[]>) => {
    const keyed = column.map((id, index) => {
      const near = neighbours.get(id) ?? [];
      const key = near.length
        ? near.reduce((sum, other) => sum + (y.get(other) ?? 0), 0) /
          near.length
        : (y.get(id) ?? 0);
      return { id, index, key };
    });
    keyed.sort((a, b) => a.key - b.key || a.index - b.index);
    column.splice(0, column.length, ...keyed.map(({ id }) => id));
    settle(column);
  };
  for (let sweep = 0; sweep < sweeps; sweep += 1) {
    for (let at = 1; at < columns.length; at += 1)
      order(columns[at] as Id[], blockers);
    for (let at = columns.length - 2; at >= 0; at -= 1)
      order(columns[at] as Id[], dependents);
  }
  const placed = new Map<Id, Placed>();
  columns.forEach((column, at) => {
    column.forEach((id, row) => {
      placed.set(id, {
        id,
        column: at,
        row,
        x: at * pitchX,
        y: y.get(id) ?? 0,
      });
    });
  });
  return {
    nodes: ids.flatMap((id) => placed.get(id) ?? []),
    curves: edges.flatMap((edge) => {
      const from = placed.get(edge.blocker_id);
      const to = placed.get(edge.dependent_id);
      if (!from || !to) return [];
      const startX = from.x + node.width;
      const endX = to.x;
      const startY = from.y + node.height / 2;
      const endY = to.y + node.height / 2;
      const lean = Math.max(reach, (endX - startX) / 2);
      return [
        {
          blocker: edge.blocker_id,
          dependent: edge.dependent_id,
          path: `M ${startX} ${startY} C ${startX + lean} ${startY}, ${endX - lean} ${endY}, ${endX} ${endY}`,
        },
      ];
    }),
    width: columns.length === 0 ? 0 : columns.length * pitchX - node.gapX,
    height: tallest === 0 ? 0 : tallest * pitchY - node.gapY,
  };
}
