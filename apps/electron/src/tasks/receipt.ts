import { useLayoutEffect, useRef } from "react";
import { commitLayout, type ShellInteraction } from "../shell/interaction.ts";

export function useTaskReceipt<Element extends HTMLElement = HTMLElement>() {
  const receipt = useRef<{
    interaction: ShellInteraction;
    outcome: "completed" | "failed";
  } | null>(null);
  const surface = useRef<Element>(null);

  useLayoutEffect(() => {
    const current = receipt.current;
    receipt.current = null;
    if (!current || !surface.current) return;
    surface.current.getBoundingClientRect();
    commitLayout(current.interaction, current.outcome);
  });

  return { receipt, surface };
}
