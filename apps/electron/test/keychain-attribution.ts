import { execFileSync } from "node:child_process";

type ProcessIdentity = {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  readonly command: string;
};

type Exclusion = ProcessIdentity & { readonly line: string };
const header =
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+ +\w+ +([^[]+)\[(\d+):[\da-f]+\] +\[([^:\]]+):([^\]]+)\] (.*)$/u;

export function classifyKeychainMatch(
  line: string,
  owned: ReadonlySet<number>,
  processTable: ReadonlyMap<number, ProcessIdentity>,
): Exclusion | undefined {
  const [, process, pid, subsystem, category, message] =
    header.exec(line) ?? [];
  const notification =
    process === "Keychain Circle Notification" &&
    subsystem === "com.apple.launchservices" &&
    category === "cas";
  const assertion =
    process === "runningboardd" &&
    subsystem === "com.apple.runningboard" &&
    category === "assertion" &&
    /osservice<com\.apple\.security\.keychain-circle-notification\(\d+\)>/u.test(
      message ?? "",
    );
  if (!notification && !assertion) return;

  const source = processTable.get(Number(pid));
  if (!source || source.command.split("/").at(-1) !== process) return;
  const visited = new Set<number>();
  let current: ProcessIdentity | undefined = source;
  while (current) {
    if (
      !Number.isSafeInteger(current.pid) ||
      current.pid < 1 ||
      !Number.isSafeInteger(current.pgid) ||
      current.pgid < 1 ||
      owned.has(current.pid) ||
      owned.has(current.pgid) ||
      visited.has(current.pid)
    )
      return;
    if (current.pid === 1) return { line, ...source };
    visited.add(current.pid);
    current = processTable.get(current.ppid);
  }
}

export function readProcessTable() {
  const output = execFileSync("/bin/ps", ["-axo", "pid=,ppid=,pgid=,comm="], {
    encoding: "utf8",
    timeout: 1000,
    maxBuffer: 1024 * 1024,
  });
  const table = new Map<number, ProcessIdentity>();
  for (const line of output.split("\n")) {
    const [, pid, ppid, pgid, command] =
      /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*)$/u.exec(line) ?? [];
    if (
      pid === undefined ||
      ppid === undefined ||
      pgid === undefined ||
      command === undefined
    )
      continue;
    table.set(Number(pid), {
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      command,
    });
  }
  return table;
}

export function watchMatches({
  stdout,
  allowProvisional,
  owned,
  tables,
}: {
  stdout: string;
  allowProvisional: boolean;
  owned: ReadonlySet<number>;
  tables: Map<string, ReturnType<typeof readProcessTable>>;
}) {
  const matches = stdout
    .split("\n")
    .filter((line) => /^\d{4}-\d{2}-\d{2}/u.test(line));
  const excluded: Exclusion[] = [];
  if (allowProvisional) {
    for (const line of matches) {
      let table = tables.get(line);
      if (!table) {
        try {
          table = readProcessTable();
        } catch {
          table = new Map();
        }
        tables.set(line, table);
      }
      const exclusion = classifyKeychainMatch(line, owned, table);
      if (exclusion) excluded.push(exclusion);
    }
  }
  return {
    matches,
    excluded,
    notification: excluded.length !== matches.length,
  };
}
