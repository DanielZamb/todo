import type {
  FileKind,
  ManagedServerFiles,
} from "../../src/managed-server/index.ts";

// An in-memory file system for the managed-server tests: every call is logged, in order, as one literal line; a link is a path that
// `realpath` answers with its target; a fault names the call that fails.
type Entry = "file" | "link" | "folder";

export function memoryFiles(
  initial: Readonly<Record<string, Entry>>,
  options: {
    readonly links?: Readonly<Record<string, string>>;
    readonly fail?: Readonly<
      Partial<Record<"mkdir" | "copy" | "rename", string>>
    >;
  } = {},
) {
  const entries = new Map(Object.entries(initial));
  const calls: string[] = [];
  const mode = (value: number) => value.toString(8).padStart(4, "0");
  const files: ManagedServerFiles = {
    async lstat(path) {
      calls.push(`lstat ${path}`);
      const entry = entries.get(path);
      if (entry === undefined) return null;
      return {
        file: entry === "file",
        symlink: entry === "link",
      } satisfies FileKind;
    },
    async realpath(path) {
      calls.push(`realpath ${path}`);
      const target = options.links?.[path];
      if (target !== undefined) return target;
      if (!entries.has(path)) throw new Error(`ENOENT ${path}`);
      return path;
    },
    async mkdir(path, folderMode) {
      calls.push(`mkdir ${path} ${mode(folderMode)}`);
      if (options.fail?.mkdir !== undefined)
        throw new Error(options.fail.mkdir);
      entries.set(path, "folder");
    },
    async copy(from, to, fileMode) {
      calls.push(`copy ${from} ${to} ${mode(fileMode)}`);
      if (options.fail?.copy !== undefined && to.includes(options.fail.copy))
        throw new Error("no space left");
      if (entries.has(to)) throw new Error(`EEXIST ${to}`);
      entries.set(to, "file");
    },
    async rename(from, to) {
      calls.push(`rename ${from} ${to}`);
      if (
        options.fail?.rename !== undefined &&
        to.includes(options.fail.rename)
      )
        throw new Error("cross-device link");
      entries.delete(from);
      entries.set(to, "file");
    },
    async remove(path) {
      calls.push(`remove ${path}`);
      entries.delete(path);
    },
  };
  return { files, calls, entries };
}

export const counter = () => {
  let next = 0;
  return () => `u${++next}`;
};
