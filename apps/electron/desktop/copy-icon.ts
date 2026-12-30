import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { WINDOW_ICON_FILE } from "./window-icon.ts";

const root = join(import.meta.dirname, "..");
const source = join(root, "packaging", WINDOW_ICON_FILE);
const destDir = join(root, "dist", "desktop");

if (existsSync(source)) {
  mkdirSync(destDir, { recursive: true });
  copyFileSync(source, join(destDir, WINDOW_ICON_FILE));
}
