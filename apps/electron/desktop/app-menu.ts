import type { MenuItemConstructorOptions } from "electron";

export interface AppMenuApi<MenuResult = unknown> {
  buildFromTemplate(template: MenuItemConstructorOptions[]): MenuResult;
  setApplicationMenu(menu: MenuResult | null): void;
}

export function buildAppMenuTemplate({
  appName,
  platform,
  onOpenDiagnostics,
}: {
  appName: string;
  platform: NodeJS.Platform;
  onOpenDiagnostics: () => Promise<void> | void;
}): MenuItemConstructorOptions[] {
  const isMac = platform === "darwin";

  const windowSubmenu: MenuItemConstructorOptions[] = [
    {
      label: "Diagnostics",
      accelerator: "CommandOrControl+Shift+D",
      click: () => {
        void onOpenDiagnostics();
      },
    },
    { type: "separator" },
    { role: "minimize" },
    { role: "zoom" },
    ...(isMac
      ? ([{ type: "separator" }, { role: "front" }] as const)
      : ([{ role: "close" }] as const)),
  ];

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ label: appName, role: "appMenu" as const }] : []),
    {
      label: "File",
      submenu: [isMac ? { role: "close" } : { role: "quit" }],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    {
      label: "Window",
      role: "windowMenu",
      submenu: windowSubmenu,
    },
  ];

  return template;
}

export function installAppMenu<MenuResult>({
  scratch,
  menuApi,
  appName,
  platform,
  onOpenDiagnostics,
}: {
  scratch: boolean;
  menuApi: AppMenuApi<MenuResult>;
  appName: string;
  platform: NodeJS.Platform;
  onOpenDiagnostics: () => Promise<void> | void;
}): MenuResult | null {
  if (scratch) {
    menuApi.setApplicationMenu(null);
    return null;
  }
  const menu = menuApi.buildFromTemplate(
    buildAppMenuTemplate({ appName, platform, onOpenDiagnostics }),
  );
  menuApi.setApplicationMenu(menu);
  return menu;
}
