"use client";

import { createParts } from "@ui-sdk/react/primitive";
import { graphCanvas } from "./graph-canvas.ts";

export const {
  Root: CanvasRoot,
  World: CanvasWorld,
  Node: CanvasNode,
} = createParts(graphCanvas, { root: "div", world: "div", node: "button" });
