// What a host shows of the managed server (P2 36eba94c): the status the server verb printed, the two builds it was compared with and
// whether the installed one needs an update. The operations of commit 2 build it; the CLI's output and the Settings section read it.
// The shapes copy the contract's `ManagedServerStatus` fields (`@todo/contract/lifecycle`, not on main yet): replace them by that
// import with the stand-ins.

export type ReportConfiguration = {
  readonly executable: string;
  readonly database: string;
  readonly port: number;
};

/** The identity `todo-server --version` prints. */
export type ReportBuild = {
  readonly build: string;
  readonly contract: string;
};

export type ManagedServerReport = {
  readonly label: string;
  readonly path: string;
  readonly installed: boolean;
  readonly loaded: boolean;
  readonly configuration: ReportConfiguration | null;
  /** `--version` of the installed program; null when nothing is installed or it could not be read. */
  readonly installedBuild: ReportBuild | null;
  /** `--version` of the bundled program; null when it could not be read. */
  readonly bundledBuild: ReportBuild | null;
  readonly needsUpdate: boolean;
  readonly endpoint: string | null;
};

// Candidate 15's words for the three states (`displayStatus`): a loaded service is "Running" whatever its plist says.
export const statusWords = ({
  installed,
  loaded,
}: Pick<ManagedServerReport, "installed" | "loaded">) =>
  loaded ? "Running" : installed ? "Installed, not running" : "Not installed";

/** The loopback address a configuration serves, or null for port 0, which the kernel chooses. */
export const endpointOf = (configuration: ReportConfiguration | null) =>
  configuration === null || configuration.port === 0
    ? null
    : `http://127.0.0.1:${configuration.port}`;

const sameBuild = (left: ReportBuild, right: ReportBuild) =>
  left.build === right.build && left.contract === right.contract;

/** Candidate 15's rule: something is installed and its build is unknown or differs from the bundled one. */
export const needsUpdate = (
  installed: boolean,
  installedBuild: ReportBuild | null,
  bundledBuild: ReportBuild | null,
) =>
  installed &&
  (installedBuild === null ||
    bundledBuild === null ||
    !sameBuild(installedBuild, bundledBuild));
