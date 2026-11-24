import { join } from "node:path";
import type { ManagedServerConfiguration } from "@todo/contract/lifecycle";
import type { Service } from "./service.ts";

const xml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

/**
 * The LaunchAgent's plist, as candidate 15 wrote it: run at load, kept alive,
 * with HOME, the database and the port in its environment and both logs in
 * the service's own folder. The managed label is the first thing a later pass
 * looks for to know the file is ours.
 */
export function plistText(
  service: Service,
  config: ManagedServerConfiguration,
) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${service.label}</string>
<key>ProgramArguments</key><array><string>${xml(config.executable)}</string></array>
<key>EnvironmentVariables</key><dict><key>HOME</key><string>${xml(service.home)}</string><key>TODO_DB</key><string>${xml(config.database)}</string><key>TODO_PORT</key><string>${config.port}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${xml(join(service.logs, "stdout.log"))}</string>
<key>StandardErrorPath</key><string>${xml(join(service.logs, "stderr.log"))}</string>
</dict></plist>
`;
}

/** The exact line that marks a plist as the one for this label. */
export const labelLine = (label: string) =>
  `<key>Label</key><string>${label}</string>`;
