import type { BrowserWindow } from "electron";
import { compactWidth, wideWindowWidth } from "./bridge.ts";

type Window = Pick<
  BrowserWindow,
  | "getBounds"
  | "getContentBounds"
  | "setBounds"
  | "setContentSize"
  | "isFullScreen"
> & {
  on(
    event: "will-resize" | "resize" | "resized" | "moved",
    listener: () => void,
  ): void;
};

export function windowMode(window: Window) {
  let wideBounds = window.getBounds();
  let resizing = false;
  const rememberWideBounds = () => {
    if (window.getContentBounds().width >= wideWindowWidth)
      wideBounds = window.getBounds();
  };
  window.on("will-resize", () => {
    resizing = true;
  });
  window.on("resize", () => {
    if (!resizing) rememberWideBounds();
  });
  window.on("resized", () => {
    resizing = false;
    rememberWideBounds();
  });
  window.on("moved", rememberWideBounds);
  return (compact: boolean) => {
    if (window.isFullScreen()) throw new Error("Exit full screen to resize.");
    if (compact) {
      rememberWideBounds();
      window.setContentSize(compactWidth, 426);
    } else {
      window.setBounds(wideBounds);
    }
  };
}
