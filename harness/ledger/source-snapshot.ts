import { createHash } from "node:crypto";
import {
  auditClean,
  auditFacts,
  type Capability,
  candidate15Pin,
  type Fact,
} from "./inventory.ts";

/**
 * A committed snapshot of the facts the source audit derives from candidate 15 at the pinned commit, so that
 * every gate can compare the Ledger against them with no candidate repository and no machine path.
 *
 * It is a text file with one record per line: `# pin`, `# derivation`, `# input` and `# sha256` headers, then
 * `fact<TAB>id<TAB>value` and `anchor<TAB>path<TAB>ranges`. The sha256 covers every other line, so editing a fact by
 * hand is a red; `source-audit.ts --regenerate <candidate-15-repo>` writes it and `--verify <repo>` proves it
 * equals what the pinned commit produces.
 */
export const snapshotFile = new URL(
  "./source-facts.snapshot.tsv",
  import.meta.url,
);
export const derivationCommand =
  "bun harness/ledger/source-audit.ts --regenerate <candidate-15-repo>";

export type Snapshot = {
  readonly pin: string;
  readonly derivation: string;
  /** The candidate 15 files the facts were derived from. */
  readonly inputs: readonly string[];
  readonly sha256: string;
  readonly facts: readonly Fact[];
  /** For each source path a Ledger row names, the non-empty lines as ranges: `1-12,14,20-31`. */
  readonly anchors: { readonly [path: string]: string };
};

/** The non-empty (after trimming) lines of a file, as 1-based ranges. */
export function lineRanges(text: string): string {
  const ranges: string[] = [];
  let start = 0;
  let end = 0;
  text.split("\n").forEach((line, index) => {
    const number = index + 1;
    if (line.trim() === "") return;
    if (start !== 0 && number === end + 1) {
      end = number;
      return;
    }
    if (start !== 0)
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
    start = number;
    end = number;
  });
  if (start !== 0) ranges.push(start === end ? `${start}` : `${start}-${end}`);
  return ranges.join(",");
}

/** Whether the 1-based `line` is inside a `lineRanges` string. */
export function inRanges(ranges: string, line: number): boolean {
  return ranges.split(",").some((range) => {
    const [from, to = from] = range.split("-").map(Number);
    return (
      from !== undefined &&
      to !== undefined &&
      Number.isInteger(line) &&
      line >= from &&
      line <= to
    );
  });
}

const field = (value: string, what: string) => {
  if (/[\t\n]/u.test(value) || value === "")
    throw new Error(`Snapshot ${what} must be one non-empty line without tabs`);
  return value;
};

function bodyLines(snapshot: Omit<Snapshot, "sha256">): string[] {
  return [
    "# Candidate 15 source facts, derived at the pinned commit. Do not edit: regenerate.",
    `# pin\t${field(snapshot.pin, "pin")}`,
    `# derivation\t${field(snapshot.derivation, "derivation")}`,
    ...snapshot.inputs.map((path) => `# input\t${field(path, "input")}`),
    ...snapshot.facts.map(
      ({ id, value }) => `fact\t${field(id, "id")}\t${field(value, "value")}`,
    ),
    ...Object.entries(snapshot.anchors)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(
        ([path, ranges]) =>
          `anchor\t${field(path, "path")}\t${field(ranges, "ranges")}`,
      ),
  ];
}

const digest = (lines: readonly string[]) =>
  createHash("sha256")
    .update(`${lines.join("\n")}\n`)
    .digest("hex");

/** The file's text: the sha256 line sits after the headers, before the facts. */
export function serializeSnapshot(snapshot: Omit<Snapshot, "sha256">): string {
  const lines = bodyLines(snapshot);
  const at = lines.findIndex((line) => line.startsWith("fact\t"));
  const head = at === -1 ? lines : lines.slice(0, at);
  const rest = at === -1 ? [] : lines.slice(at);
  return `${[...head, `# sha256\t${digest(lines)}`, ...rest].join("\n")}\n`;
}

export class SnapshotError extends Error {}

/** Reads the file's text back, refusing a wrong hash, a pin other than the Ledger's, or a malformed line. */
export function parseSnapshot(text: string): Snapshot {
  let pin: string | undefined;
  let derivation: string | undefined;
  let sha256: string | undefined;
  const inputs: string[] = [];
  const facts: Fact[] = [];
  const anchors: Record<string, string> = {};
  const covered: string[] = [];
  for (const line of text.split("\n").slice(0, -1)) {
    if (line.startsWith("# sha256\t")) {
      if (sha256 !== undefined) throw new SnapshotError("Two sha256 lines");
      sha256 = line.slice("# sha256\t".length);
      continue;
    }
    covered.push(line);
    const cells = line.split("\t");
    if (line.startsWith("# Candidate 15 source facts")) continue;
    if (cells[0] === "# pin" && cells.length === 2) pin = cells[1];
    else if (cells[0] === "# derivation" && cells.length === 2)
      derivation = cells[1];
    else if (cells[0] === "# input" && cells.length === 2 && cells[1])
      inputs.push(cells[1]);
    else if (cells[0] === "fact" && cells.length === 3 && cells[1] && cells[2])
      facts.push({ id: cells[1], value: cells[2] });
    else if (
      cells[0] === "anchor" &&
      cells.length === 3 &&
      cells[1] &&
      cells[2]
    ) {
      if (cells[1] in anchors)
        throw new SnapshotError(`Anchor path ${cells[1]} appears twice`);
      anchors[cells[1]] = cells[2];
    } else
      throw new SnapshotError(`Malformed snapshot line: ${line.slice(0, 80)}`);
  }
  if (!pin || !derivation || !sha256)
    throw new SnapshotError(
      "The snapshot needs a pin, a derivation and a sha256",
    );
  if (sha256 !== digest(covered))
    throw new SnapshotError(
      "The snapshot's sha256 does not match its content: regenerate it, never edit it",
    );
  if (pin !== candidate15Pin)
    throw new SnapshotError(
      `The snapshot is of ${pin}, not of the pinned candidate 15 commit ${candidate15Pin}`,
    );
  if (derivation !== derivationCommand)
    throw new SnapshotError(
      "The snapshot's derivation command is not the one this audit documents",
    );
  return { pin, derivation, inputs, sha256, facts, anchors };
}

/** The facts a Ledger row set states for the sections the source audit covers. */
export function actualFacts(
  rows: readonly Capability[],
  checkCliSchemas: boolean,
): Fact[] {
  const sections = [
    "http.operation.",
    "cli.command.",
    "cli.flag.",
    "cli.server.",
    "cli.error.",
    "sse.event.",
    "sse.frame.",
    "http.task-version.",
    ...(checkCliSchemas ? ["cli.task-version."] : []),
  ];
  return rows
    .filter(({ id }) => sections.some((prefix) => id.startsWith(prefix)))
    .filter(
      ({ id }) =>
        ![
          "cli.task-version.attach.task",
          "cli.task-version.detach.task",
          "cli.task-version.label-attachment.task",
        ].includes(id),
    )
    .map(({ id, candidate }) => ({
      id,
      value: id.startsWith("cli.error.")
        ? (candidate.split(";", 1)[0] ?? "")
        : (candidate.split(" | ", 1)[0] ?? ""),
    }));
}

/**
 * The audit against a snapshot, with no repository: the Ledger's facts against the snapshot's, no duplicate id, and every
 * row's `path:line` anchor inside the snapshot's ranges. A path the snapshot does not hold is its own finding.
 */
export function auditAgainstSnapshot(
  snapshot: Snapshot,
  rows: readonly Capability[],
) {
  const audit = auditFacts(snapshot.facts, actualFacts(rows, false));
  const identity = auditFacts(
    [],
    rows.map(({ id }) => ({ id, value: "" })),
  );
  const badAnchors: { id: string; source: string }[] = [];
  const missingAnchorPaths: { id: string; source: string }[] = [];
  for (const { id, source } of rows) {
    const [path, line] = source.split(":");
    const ranges = path === undefined ? undefined : snapshot.anchors[path];
    if (ranges === undefined) missingAnchorPaths.push({ id, source });
    else if (!inRanges(ranges, Number(line))) badAnchors.push({ id, source });
  }
  return {
    audit,
    duplicateIds: identity.duplicates.actual,
    badAnchors,
    missingAnchorPaths,
    clean:
      auditClean(audit) &&
      identity.duplicates.actual.length === 0 &&
      badAnchors.length === 0 &&
      missingAnchorPaths.length === 0,
  };
}
