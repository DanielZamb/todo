import { EventEmitter } from "node:events";
import { expect, it } from "@effect/vitest";
import { windowMode } from "../desktop/window-mode.ts";

function nativeWindow() {
  let bounds = { x: 40, y: 80, width: 1100, height: 750 };
  let fullScreen = false;
  const events = new EventEmitter();
  const window = {
    on: events.on.bind(events),
    getBounds: () => ({ ...bounds }),
    getContentBounds: () => ({
      ...bounds,
      y: bounds.y + 32,
      height: bounds.height - 32,
    }),
    setContentSize: (width: number, height: number) => {
      bounds = { ...bounds, width, height: height + 32 };
      events.emit("resize");
    },
    setBounds: (next: typeof bounds) => {
      bounds = { ...next };
      events.emit("resize");
    },
    isFullScreen: () => fullScreen,
  };
  return {
    window,
    setFullScreen: () => {
      fullScreen = true;
    },
    beginDrag: () => events.emit("will-resize"),
    finishDrag: () => events.emit("resized"),
  };
}

it("enters 393 by 426 Compact and restores the last settled wide bounds", () => {
  const { window, beginDrag, finishDrag } = nativeWindow();
  const setCompact = windowMode(window);
  window.setBounds({ x: 61, y: 102, width: 1024, height: 708 });
  beginDrag();
  window.setContentSize(720, 620);
  window.setContentSize(393, 426);
  finishDrag();
  setCompact(false);
  expect(window.getBounds()).toEqual({
    x: 61,
    y: 102,
    width: 1024,
    height: 708,
  });
  setCompact(true);
  expect(window.getContentBounds()).toEqual({
    x: 61,
    y: 134,
    width: 393,
    height: 426,
  });
  setCompact(false);
  expect(window.getBounds()).toEqual({
    x: 61,
    y: 102,
    width: 1024,
    height: 708,
  });
});

it("keeps fullscreen bounds when Compact is requested", () => {
  const { window, setFullScreen } = nativeWindow();
  const setCompact = windowMode(window);
  setFullScreen();
  expect(() => setCompact(true)).toThrow("Exit full screen to resize.");
  expect(window.getBounds()).toEqual({
    x: 40,
    y: 80,
    width: 1100,
    height: 750,
  });
});
