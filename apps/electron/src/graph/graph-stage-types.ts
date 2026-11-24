import type { DependencyGraph } from "@todo/client-core";
import type { Task } from "../tasks/commands.ts";
import type { GraphCanvasController } from "./graph-canvas.ts";
import type { GraphEditGate } from "./graph-dependency-edit.ts";
import type { Layout } from "./graph-layout.ts";
import type { StageState } from "./graph-stage-state.ts";

type Id = Task["id"];
type Report = DependencyGraph["report"];

export type GraphStageActions = {
  close(event?: Event): void;
  openTask(task: Task): void;
  showDependencies(id: Id, event?: Event): void;
  editGate(id: Id): GraphEditGate;
  editDependencies(id: Id, event?: Event): void;
  focusNode(id: Id, event?: Event): void;
  preview(id: Id, event?: Event): void;
  activate(id: Id): void;
  context(id: Id, event?: Event): void;
  expand(id: Id, event?: Event): void;
  toggleWhole(event?: Event): void;
  zoomIn(event?: Event): void;
  zoomOut(event?: Event): void;
  reset(event?: Event): void;
  retry(event?: Event): void;
  setDiagram(on: boolean, event?: Event): void;
  setSearchQuery(value: string): void;
  setMenuOpen(open: boolean, event?: Event): void;
  rowMenuOpen(open: boolean, event?: Event): void;
  copyMermaid(): void;
  viewportMoved(reason: string, event?: Event): void;
};

export type GraphStageViewProps = {
  report: Report | null;
  chain: readonly Id[];
  layout: Layout | null;
  visible: readonly Id[];
  state: StageState;
  searchQuery: string;
  rootTitle: string;
  compact: boolean;
  diagram: boolean;
  online: boolean;
  loadError?: string;
  projects: ReadonlyMap<string, string>;
  handle: GraphCanvasController;
  menuOpen: boolean;
  copied: boolean;
  actions: GraphStageActions;
};
