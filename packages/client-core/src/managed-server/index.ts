export { copyServerPair } from "./copy-pair.ts";
export { serverEnvironment } from "./environment.ts";
export {
  checkInstallInput,
  checkPort,
  engineSidecarName,
  isManagedProgram,
  managedServerCutover,
  normalizedPath,
  realHomeMessage,
  realHomeRefusal,
  refuseRealHome,
  serverDestination,
  serverProgramName,
} from "./guards.ts";
export type {
  FileKind,
  ManagedServerFiles,
  ManagedServerPorts,
  PortProbe,
  RunCall,
  RunResult,
} from "./ports.ts";
export {
  type ConformanceCase,
  type ConformanceCheck,
  type ConformanceHost,
  conformanceCases,
} from "./ports-conformance.ts";
export {
  endpointOf,
  type ManagedServerReport,
  needsUpdate,
  type ReportBuild,
  type ReportConfiguration,
  statusWords,
} from "./report.ts";
