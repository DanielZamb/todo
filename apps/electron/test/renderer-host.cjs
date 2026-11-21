const { BrowserWindow } = require("electron");
const { createInterface } = require("node:readline");

require("./main.cjs");

const input = createInterface({ input: process.stdin });
input.on("close", () => input.close());
input.on("line", (line) => {
  const window = BrowserWindow.getAllWindows()[0];
  if (!window || window.isDestroyed()) return;
  if (line === "resize-narrow") window.setContentSize(393, 426);
  if (line === "resize-wide") window.setContentSize(1024, 676);
  if (/^bounds \d+$/u.test(line)) {
    process.stdout.write(
      `${JSON.stringify({
        kind: "native-bounds",
        serial: Number(line.split(" ")[1]),
        bounds: window.getBounds(),
        content: window.getContentBounds(),
        focused: window.isFocused(),
      })}\n`,
    );
  }
});
