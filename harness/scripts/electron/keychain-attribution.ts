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

const circleService =
  /osservice<com\.apple\.security\.keychain-circle-notification\(\d+\)>/u;
const signatures: readonly {
  process: string;
  subsystem: string;
  category?: string;
  message?: RegExp;
}[] = [
  {
    process: "Keychain Circle Notification",
    subsystem: "com.apple.launchservices",
    category: "cas",
  },
  {
    process: "runningboardd",
    subsystem: "com.apple.runningboard",
    category: "assertion",
    message: circleService,
  },
  {
    process: "runningboardd",
    subsystem: "com.apple.runningboard",
    message: new RegExp(
      String.raw`(?:^|<RBProcessState\|[ \t]+)identity:${circleService.source}(?=[ \t]|$)`,
      "u",
    ),
  },
];

export function classifyKeychainMatch(
  line: string,
  owned: ReadonlySet<number>,
  processTable: ReadonlyMap<number, ProcessIdentity>,
): Exclusion | undefined {
  const [, process, pid, subsystem, category, message] =
    header.exec(line) ?? [];
  if (
    !signatures.some(
      (signature) =>
        process === signature.process &&
        subsystem === signature.subsystem &&
        (signature.category === undefined || category === signature.category) &&
        (signature.message === undefined ||
          signature.message.test(message ?? "")),
    )
  )
    return;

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
  owned,
  tables,
}: {
  stdout: string;
  owned: ReadonlySet<number>;
  tables: Map<string, ReturnType<typeof readProcessTable>>;
}) {
  const matches = stdout
    .split("\n")
    .filter((line) => /^\d{4}-\d{2}-\d{2}/u.test(line));
  const excluded: Exclusion[] = [];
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
  return {
    matches,
    excluded,
    notification: excluded.length !== matches.length,
  };
}
