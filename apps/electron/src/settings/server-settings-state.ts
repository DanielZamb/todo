import {
  type ManagedServerReport,
  realHomeMessage,
  statusWords,
} from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";

// The Settings section "Managed local server" (P2 36eba94c): what it shows and which controls work in each state, in candidate 15's
// words (`ServerSettingsView.swift`). Pure: the markup is server-settings.tsx, the actions come from the managed-server module.
export type ServerAction =
  | "refresh"
  | "install"
  | "update"
  | "repair"
  | "restart"
  | "uninstall";

/** Each action is one interaction of the profiler's category I29, with the subtype its own vocabulary names. */
export const serverInteractions = {
  refresh: { inventory_id: "I29", subtype: "serverStatus" },
  install: { inventory_id: "I29", subtype: "installServer" },
  update: { inventory_id: "I29", subtype: "updateServer" },
  repair: { inventory_id: "I29", subtype: "repairServer" },
  restart: { inventory_id: "I29", subtype: "restartServer" },
  uninstall: { inventory_id: "I29", subtype: "uninstallServer" },
} as const satisfies Record<ServerAction, InteractionCategory>;

export type ServerSettingsState =
  /** The service's HOME is the person's own home folder, which the managed server does not go into yet. */
  | { readonly kind: "real_home" }
  | { readonly kind: "reading" }
  | { readonly kind: "unavailable"; readonly message: string }
  | {
      readonly kind: "report";
      readonly report: ManagedServerReport;
      /** The action in flight, if any. */
      readonly busy: ServerAction | null;
      /** What the last action's failure said; the report it left is still the last good one. */
      readonly error: string | null;
      readonly confirmUninstall: boolean;
    };

export type ControlState = "enabled" | "disabled" | "unavailable";

export type ServerControl = {
  readonly id: ServerAction;
  readonly label: string;
  readonly state: ControlState;
  /** A tooltip: what Repair does, or "Not available yet" for an `unavailable` control. */
  readonly title?: string;
};

export type ServerSettingsView = {
  readonly rows: readonly (readonly [label: string, value: string])[];
  /** Why the section does nothing yet: set only in the `real_home` state. */
  readonly note: string | null;
  /** The database and port fields, with their note; present only while nothing is installed. */
  readonly form: { readonly note: string } | null;
  readonly controls: readonly ServerControl[];
  readonly progress: string | null;
  readonly error: string | null;
  readonly confirm: {
    readonly question: string;
    readonly confirm: string;
  } | null;
  readonly footnote: string;
};

export const notAvailableYet = "Not available yet";
export const defaultServerPort = "4311";

const bundledServerMissingMessage =
  "The bundled local server is not available in this desktop build. Reinstall Todo or configure a Server URL above.";
const serverPermissionMessage =
  "Todo does not have permission to run the bundled local server. Check app permissions or configure a Server URL above.";
const genericServerErrorMessage =
  "Could not reach the managed local server. Try refreshing or check your Server URL above.";

const posixErrorPattern =
  /\b(?:ENOENT|EACCES|EPERM|ECONNREFUSED|ETIMEDOUT|EADDRINUSE|ENOTDIR|EISDIR|ESRCH|EPIPE|EMFILE|ENFILE|ENAMETOOLONG|EXDEV|EROFS)\b/iu;
const unixPathPattern = /(?:^|[\s"'(:=])\/[A-Za-z0-9._-]+\/[^\s'":)]+/u;
const windowsPathPattern = /[A-Za-z]:\\[^\s'":)]+/u;
const spawnPrefixPattern = /\bspawn\s+/iu;

/** Strips raw POSIX error codes, spawn commands, and filesystem paths from Managed local server errors before display. */
export function sanitizeManagedServerDisplayError(
  message: string,
  errorCode?: string,
): string {
  const trimmed = message.trim();
  const normalizedCode = errorCode?.trim().toUpperCase();
  if (normalizedCode === "ENOENT" || /\bENOENT\b/iu.test(trimmed)) {
    return bundledServerMissingMessage;
  }
  if (
    normalizedCode === "EACCES" ||
    normalizedCode === "EPERM" ||
    /\b(?:EACCES|EPERM)\b/iu.test(trimmed)
  ) {
    return serverPermissionMessage;
  }
  if (trimmed.length === 0) {
    return "Managed server operation failed.";
  }
  if (
    posixErrorPattern.test(trimmed) ||
    spawnPrefixPattern.test(trimmed) ||
    unixPathPattern.test(trimmed) ||
    windowsPathPattern.test(trimmed)
  ) {
    return genericServerErrorMessage;
  }
  return trimmed;
}

const footnote =
  "Uninstall stops the LaunchAgent and removes its plist. The database and server logs remain. No installation runs automatically.";
const formNote =
  "Choose the database explicitly. Install starts the bundled server at this loopback port and keeps it running after the app closes.";
const repairHelp =
  "Repair the LaunchAgent using its saved configuration and restart the server.";
const restartHelp =
  "Restart the installed managed server using its saved configuration.";
const unavailableStatus: readonly [string, string] = [
  "Status",
  "Status unavailable",
];

const control = (
  id: ServerAction,
  label: string,
  state: ControlState,
  title?: string,
): ServerControl => ({
  id,
  label,
  state,
  ...(state === "unavailable"
    ? { title: notAvailableYet }
    : title === undefined
      ? {}
      : { title }),
});

const base = {
  note: null,
  form: null,
  progress: null,
  error: null,
  confirm: null,
  footnote,
} as const;

export function serverSettingsView(
  state: ServerSettingsState,
  form: { readonly database: string },
  connectedOrigin?: string,
): ServerSettingsView {
  switch (state.kind) {
    case "real_home":
      return {
        ...base,
        rows: [],
        note: realHomeMessage,
        controls: [
          control("refresh", "Refresh status", "unavailable"),
          control("install", "Install server", "unavailable"),
          control("uninstall", "Uninstall…", "unavailable"),
        ],
      };
    case "reading":
      return {
        ...base,
        rows: [unavailableStatus],
        progress: "Reading server lifecycle…",
        controls: [
          control("refresh", "Refresh status", "disabled"),
          control("install", "Install server", "disabled"),
          control("uninstall", "Uninstall…", "disabled"),
        ],
      };
    case "unavailable":
      return {
        ...base,
        rows: [unavailableStatus],
        error: state.message,
        controls: [
          control("refresh", "Refresh status", "enabled"),
          control("install", "Install server", "disabled"),
          control("uninstall", "Uninstall…", "disabled"),
        ],
      };
    case "report": {
      const { report, busy } = state;
      const idle = busy === null;
      const rows: [string, string][] = [
        ["Status", statusWords(report)],
        [
          "Installed server build",
          report.installedBuild?.build ?? "Not installed / unknown",
        ],
        ["Bundled server build", report.bundledBuild?.build ?? "Unknown"],
      ];
      if (report.configuration !== null) {
        rows.push(
          ["Database", report.configuration.database],
          ["Executable", report.configuration.executable],
          [
            "Managed address",
            report.endpoint ?? "Dynamic port · see server log",
          ],
        );
        if (
          report.endpoint !== null &&
          connectedOrigin !== undefined &&
          connectedOrigin !== report.endpoint
        ) {
          rows.push([
            "Address mismatch",
            `Connected to ${connectedOrigin}, configured for ${report.endpoint}`,
          ]);
        }
      }
      const enabled = (on: boolean): ControlState =>
        idle && on ? "enabled" : "disabled";
      const controls: ServerControl[] = [
        control("refresh", "Refresh status", enabled(true)),
      ];
      if (report.installed) {
        if (report.needsUpdate)
          controls.push(control("update", "Update server", enabled(true)));
        controls.push(
          control("repair", "Repair", enabled(true), repairHelp),
          control("restart", "Restart server", enabled(true), restartHelp),
        );
      } else {
        controls.push(
          control(
            "install",
            "Install server",
            enabled(!report.loaded && form.database !== ""),
          ),
        );
      }
      controls.push(
        control(
          "uninstall",
          "Uninstall…",
          enabled(report.installed || report.loaded),
        ),
      );
      return {
        ...base,
        rows,
        form: report.configuration === null ? { note: formNote } : null,
        controls,
        progress: idle ? null : "Reading server lifecycle…",
        error: state.error,
        confirm: state.confirmUninstall
          ? {
              question: "Stop and uninstall the managed server?",
              confirm: "Uninstall server",
            }
          : null,
      };
    }
  }
}
