import { useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import type { Task } from "./commands.ts";

export type ProfileView = Extract<
  ReturnType<DesktopSession["getView"]>,
  { kind: "profile" }
>;

export type OpenProfileTask = (
  profileId: Task["profile_id"],
  taskId: Task["id"],
  event: Event | undefined,
) => void;

/** Subscribes a mounted Workspace to main-process application menu actions. */
export function useDesktopMenuActions(
  bridge: Pick<DesktopBridge, "menu">,
  onQuickAdd: (event?: Event) => void,
) {
  const [toggleCompactSignal, setToggleCompactSignal] = useState(0);
  const [toggleAppearanceSignal, setToggleAppearanceSignal] = useState(0);
  const quickAddRef = useRef(onQuickAdd);
  quickAddRef.current = onQuickAdd;

  useEffect(() => {
    const menu = bridge.menu;
    if (!menu) return;
    const unsubQuickAdd = menu.onQuickAdd(() => quickAddRef.current());
    const unsubCompact = menu.onToggleCompact(() =>
      setToggleCompactSignal((count) => count + 1),
    );
    const unsubAppearance = menu.onToggleAppearance(() =>
      setToggleAppearanceSignal((count) => count + 1),
    );
    return () => {
      unsubQuickAdd();
      unsubCompact();
      unsubAppearance();
    };
  }, [bridge]);

  return { toggleCompactSignal, toggleAppearanceSignal };
}
