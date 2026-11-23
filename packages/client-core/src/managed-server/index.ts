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
