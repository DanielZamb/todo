import type { MenuItemConstructorOptions } from "electron";

export interface AppMenuApi<MenuResult = unknown> {
  buildFromTemplate(template: MenuItemConstructorOptions[]): MenuResult;
  setApplicationMenu(menu: MenuResult | null): void;
}

export type AppMenuFocusedWindow = Parameters<
  NonNullable<MenuItemConstructorOptions["click"]>
>[1];

export interface AppMenuOptions {
  readonly appName: string;
  readonly platform: NodeJS.Platform;
  readonly compact?: boolean;
  readonly onOpenDiagnostics: () => Promise<void> | void;
  readonly onOpenSettings?: () => Promise<void> | void;
  readonly onQuickAdd?: () => Promise<void> | void;
  readonly onShowTodo?: () => Promise<void> | void;
  readonly onToggleCompact?: () => Promise<void> | void;
  readonly onToggleAppearance?: (
    focusedWindow: AppMenuFocusedWindow,
  ) => Promise<void> | void;
}

export interface InstallAppMenuOptions<MenuResult> extends AppMenuOptions {
  readonly scratch: boolean;
  readonly menuApi: AppMenuApi<MenuResult>;
}

export interface AppMenuController<MenuResult> {
  getCompact(): boolean;
  setCompact(compact: boolean): MenuResult | null;
  rebuild(): MenuResult | null;
}

/**
 * Builds the native application menu template across macOS (`appMenu` + `File`/`Edit`/`View`/`Window`)
 * and Windows/Linux (`File` hosting Settings, Quick add, Show Todo, Quit).
 */
export function buildAppMenuTemplate({
  appName,
  platform,
  compact = false,
  onOpenDiagnostics,
  onOpenSettings,
  onQuickAdd,
  onShowTodo,
  onToggleCompact,
  onToggleAppearance,
}: AppMenuOptions): MenuItemConstructorOptions[] {
  const isMac = platform === "darwin";

  const macAppMenu: MenuItemConstructorOptions = {
    label: appName,
    role: "appMenu",
    submenu: [
      { role: "about" },
      { type: "separator" },
      {
        label: "Settings…",
        accelerator: "CommandOrControl+,",
        click: () => {
          void onOpenSettings?.();
        },
      },
      {
        label: "Quick add",
        accelerator: "CommandOrControl+Shift+N",
        click: () => {
          void onQuickAdd?.();
        },
      },
      {
        label: "Show Todo",
        click: () => {
          void onShowTodo?.();
        },
      },
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit", accelerator: "CommandOrControl+Q" },
    ],
  };

  const fileSubmenu: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: "New Task",
          accelerator: "CommandOrControl+N",
          click: () => {
            void onQuickAdd?.();
          },
        },
        { type: "separator" },
        { role: "close" },
      ]
    : [
        {
          label: "New Task",
          accelerator: "CommandOrControl+N",
          click: () => {
            void onQuickAdd?.();
          },
        },
        {
          label: "Quick add",
          accelerator: "CommandOrControl+Shift+N",
          click: () => {
            void onQuickAdd?.();
          },
        },
        {
          label: "Show Todo",
          click: () => {
            void onShowTodo?.();
          },
        },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "CommandOrControl+,",
          click: () => {
            void onOpenSettings?.();
          },
        },
        { type: "separator" },
        { role: "quit", accelerator: "CommandOrControl+Q" },
      ];

  const viewSubmenu: MenuItemConstructorOptions[] = [
    {
      type: "checkbox",
      label: "Compact mode",
      accelerator: "CommandOrControl+Shift+M",
      checked: Boolean(compact),
      click: () => {
        void onToggleCompact?.();
      },
    },
    {
      label: "Toggle appearance",
      accelerator: "CommandOrControl+Shift+L",
      click: (_item, focusedWindow) => {
        void onToggleAppearance?.(focusedWindow);
      },
    },
    { type: "separator" },
    { role: "reload" },
    { role: "forceReload" },
    { role: "toggleDevTools" },
    { type: "separator" },
    { role: "resetZoom" },
    { role: "zoomIn" },
    { role: "zoomOut" },
    { type: "separator" },
    { role: "togglefullscreen" },
  ];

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

  return [
    ...(isMac ? [macAppMenu] : []),
    {
      label: "File",
      submenu: fileSubmenu,
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: viewSubmenu,
    },
    {
      label: "Window",
      role: "windowMenu",
      submenu: windowSubmenu,
    },
  ];
}

/** Installs the native application menu, or clears it when running in `--scratch` mode. */
export function installAppMenu<MenuResult>({
  scratch,
  menuApi,
  ...templateOptions
}: InstallAppMenuOptions<MenuResult>): MenuResult | null {
  if (scratch) {
    menuApi.setApplicationMenu(null);
    return null;
  }
  const menu = menuApi.buildFromTemplate(buildAppMenuTemplate(templateOptions));
  menuApi.setApplicationMenu(menu);
  return menu;
}

/** Installs the application menu and keeps the `View > Compact mode` checkbox synchronized. */
export function createAppMenuController<MenuResult>(
  options: InstallAppMenuOptions<MenuResult>,
): AppMenuController<MenuResult> {
  let compact = Boolean(options.compact);

  function rebuild(): MenuResult | null {
    return installAppMenu({
      ...options,
      compact,
    });
  }

  rebuild();

  return {
    getCompact: () => compact,
    setCompact(next) {
      compact = next;
      return rebuild();
    },
    rebuild,
  };
}
