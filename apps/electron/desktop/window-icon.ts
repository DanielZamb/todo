import { existsSync } from "node:fs";
import { join } from "node:path";

export const WINDOWS_APP_USER_MODEL_ID = "com.todo.desktop";
export const WINDOW_ICON_FILE = "Todo.ico";

export interface WindowsIdentityApp {
  setAppUserModelId?(id: string): void;
}

export function resolveWindowIconPath(input: {
  readonly platform: NodeJS.Platform;
  readonly appPath: string;
  readonly resourcesPath?: string;
  readonly exists?: (path: string) => boolean;
}): string | undefined {
  if (input.platform !== "win32") return undefined;
  const exists = input.exists ?? existsSync;
  const candidates = [
    join(input.appPath, "dist", "desktop", WINDOW_ICON_FILE),
    join(input.appPath, "packaging", WINDOW_ICON_FILE),
    ...(input.resourcesPath
      ? [join(input.resourcesPath, WINDOW_ICON_FILE)]
      : []),
  ];
  return candidates.find((candidate) => exists(candidate));
}

export function configureWindowsAppIdentity(
  desktopApp: WindowsIdentityApp,
  platform: NodeJS.Platform,
  scratch: boolean,
): boolean {
  if (platform !== "win32" || scratch) return false;
  desktopApp.setAppUserModelId?.(WINDOWS_APP_USER_MODEL_ID);
  return true;
}
