import { runtimeFailure } from "../failures.ts";
import {
  engineSidecarName,
  normalizedPath,
  serverDestination,
} from "./guards.ts";
import type { ManagedServerPorts } from "./ports.ts";

// The bundled server and its SQLite Engine sidecar, copied into the managed folder (P2 36eba94c). Each file is written to a unique
// temporary name beside its destination and renamed into place, the sidecar first and the program second: a running process keeps
// the old file, so a replacement is safe, and a reader never sees half a file. The folder is 0700, the program 0755, the sidecar 0644.
// A KeepAlive restart between the two renames would run the old program with the new sidecar: a window of milliseconds, named in
// the unit's report; the Engine check refuses an older SQLite.
export const folderMode = 0o700;
export const programMode = 0o755;
export const sidecarMode = 0o644;

const failed = (message: string) =>
  runtimeFailure("managed_server_failed", message);

const detail = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function copyServerPair(
  ports: Pick<ManagedServerPorts, "home" | "bundled" | "files" | "unique">,
) {
  const { files } = ports;
  const destination = serverDestination(ports.home);
  const bundled = normalizedPath(ports.bundled);
  const source = {
    program: bundled,
    sidecar: `${bundled.slice(0, bundled.lastIndexOf("/"))}/${engineSidecarName}`,
  };
  const sidecarSource = await files.lstat(source.sidecar);
  if (!sidecarSource?.file)
    throw runtimeFailure(
      "managed_server_refused",
      `Refusing to install: ${engineSidecarName} must be a file beside the bundled server.`,
    );
  const programSource = await files.lstat(source.program);
  if (!programSource?.file)
    throw runtimeFailure(
      "managed_server_refused",
      "Refusing to install: the bundled server is not a file.",
    );
  // The two folders on the way and each target: a link anywhere along it would send the copy somewhere else.
  const parent = destination.directory.slice(
    0,
    destination.directory.lastIndexOf("/"),
  );
  for (const path of [
    parent,
    destination.directory,
    destination.sidecar,
    destination.program,
  ]) {
    if ((await files.lstat(path))?.symlink)
      throw runtimeFailure(
        "managed_server_refused",
        "Refusing to replace a server executable through a symbolic link.",
      );
  }
  try {
    await files.mkdir(destination.directory, folderMode);
  } catch (error) {
    throw failed(`Could not create the server folder: ${detail(error)}`);
  }
  for (const [from, to, mode] of [
    [source.sidecar, destination.sidecar, sidecarMode],
    [source.program, destination.program, programMode],
  ] as const) {
    const temporary = `${to}.${ports.unique()}.tmp`;
    try {
      await files.copy(from, temporary, mode);
      await files.rename(temporary, to);
    } catch (error) {
      await files.remove(temporary).catch(() => undefined);
      throw failed(`Could not copy the server: ${detail(error)}`);
    }
  }
  return destination;
}
