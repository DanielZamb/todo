import { isAbsolute, join } from "node:path";
import { isManagedServiceLabel } from "@todo/contract/lifecycle";
import { Refused } from "./failure.ts";
import type { Launchctl } from "./launchctl.ts";

/** One managed LaunchAgent: where it lives and how to reach launchd for it. */
export interface Service {
  readonly home: string;
  readonly label: string;
  readonly run: Launchctl;
  /** The identity of the binary running, as `status` reports it. */
  readonly build: string;
  readonly contract: string;
  readonly directory: string;
  readonly path: string;
  readonly logs: string;
  readonly domain: string;
  readonly target: string;
}

/**
 * The service for a label and a user. A label that is not the managed one is
 * refused here, before any file or launchctl access, by every verb.
 */
export function service(options: {
  readonly home: string;
  readonly uid: number;
  readonly label: string;
  readonly run: Launchctl;
  readonly build: string;
  readonly contract: string;
}): Service {
  const { home, uid, label, run, build, contract } = options;
  if (!isManagedServiceLabel(label))
    throw new Refused(
      `Refusing to manage ${JSON.stringify(label)}: TODO_SERVICE_LABEL must be com.todo.server or com.todo.server.<suffix>`,
      "not_managed_label",
    );
  if (!isAbsolute(home)) throw new Refused("HOME must be absolute");
  const directory = join(home, "Library", "LaunchAgents");
  const domain = `gui/${uid}`;
  return {
    home,
    label,
    run,
    build,
    contract,
    directory,
    path: join(directory, `${label}.plist`),
    logs: join(home, "Library", "Logs", label),
    domain,
    target: `${domain}/${label}`,
  };
}
