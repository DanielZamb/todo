import {
  type ManagedServerReport,
  type ReportBuild,
  statusWords,
} from "@todo/client-core";
import { Schema } from "effect";
import type { ServerAction } from "./server-input.ts";
import { serverActions } from "./server-input.ts";

// What `todo server …` prints (P2 36eba94c). Candidate 15 had no such command (its Mac app did this), so there is nothing to match
// byte for byte; the human forms use the words of candidate 15's Settings section so the two products say the same.
const Build = Schema.Struct({ build: Schema.String, contract: Schema.String });

export const ServerResponse = Schema.Struct({
  generated_at: Schema.String,
  action: Schema.Literals(serverActions),
  server: Schema.Struct({
    label: Schema.String,
    path: Schema.String,
    installed: Schema.Boolean,
    loaded: Schema.Boolean,
    configuration: Schema.NullOr(
      Schema.Struct({
        executable: Schema.String,
        database: Schema.String,
        port: Schema.Number,
      }),
    ),
    installed_build: Schema.NullOr(Build),
    bundled_build: Schema.NullOr(Build),
    needs_update: Schema.Boolean,
    endpoint: Schema.NullOr(Schema.String),
  }),
  copy_folder: Schema.String,
});

/** What an action leaves: the report, and the folder the server's own copy lives in, which an uninstall leaves behind. */
export type ServerResult = {
  readonly action: ServerAction;
  readonly report: ManagedServerReport;
  readonly copyFolder: string;
};

const build = ({ build, contract }: ReportBuild) => ({ build, contract });

export function serverResponse(
  { action, report, copyFolder }: ServerResult,
  generatedAt: string,
): typeof ServerResponse.Type {
  return {
    generated_at: generatedAt,
    action,
    server: {
      label: report.label,
      path: report.path,
      installed: report.installed,
      loaded: report.loaded,
      configuration:
        report.configuration === null
          ? null
          : {
              executable: report.configuration.executable,
              database: report.configuration.database,
              port: report.configuration.port,
            },
      installed_build:
        report.installedBuild === null ? null : build(report.installedBuild),
      bundled_build:
        report.bundledBuild === null ? null : build(report.bundledBuild),
      needs_update: report.needsUpdate,
      endpoint: report.endpoint,
    },
    copy_folder: copyFolder,
  };
}

const after = ({ action, copyFolder }: ServerResult) => {
  switch (action) {
    case "status":
      return undefined;
    case "install":
      return "Installed. The server keeps running after this command ends.";
    case "update":
      return "Updated and restarted.";
    case "repair":
      return "Repaired from the saved configuration and restarted.";
    case "restart":
      return "Restarted from the saved configuration.";
    case "uninstall":
      return `Uninstalled. The database and the server logs stay, and so does the server's copy in ${copyFolder}.`;
  }
};

/** The lines of the human forms: candidate 15's Settings labels, in its order, then what the action did. */
function lines(result: ServerResult) {
  const { report } = result;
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
      ["Managed address", report.endpoint ?? "Dynamic port · see server log"],
    );
  }
  const notes = [
    ...(report.needsUpdate
      ? [
          "The installed server is not the bundled build. Run todo server update.",
        ]
      : []),
    ...[after(result)].flatMap((note) => (note === undefined ? [] : [note])),
  ];
  return { rows, notes };
}

export function serverText(
  result: ServerResult,
  format: "md" | "table",
): string {
  const { rows, notes } = lines(result);
  if (format === "table")
    return `${[
      ...rows.map(([label, value]) => `${label}\t${value}`),
      ...notes.map((note) => `Note\t${note}`),
    ].join("\n")}\n`;
  return `# Managed server\n\n${rows
    .map(([label, value]) => `- ${label}: ${value}`)
    .join("\n")}\n${notes.length ? `\n${notes.join("\n")}\n` : ""}`;
}
