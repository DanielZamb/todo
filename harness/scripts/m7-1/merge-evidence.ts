import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import {
  auditFacts,
  type CandidateEvidence,
  type Capability,
  type Evidence,
  loadInventory,
  type RewriteEvidence,
  withEvidence,
} from "../../ledger/inventory.ts";
import { readLedger } from "../../ledger/query.ts";

const citationFields = {
  scenario: Schema.String,
  citation: Schema.String,
};

const fragmentSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    candidate: Schema.optionalKey(Schema.Struct(citationFields)),
    rewrite: Schema.optionalKey(
      Schema.Struct({
        ...citationFields,
        kind: Schema.Literals([
          "differential",
          "approved-difference",
          "absence",
        ]),
        result: Schema.Literal("green"),
      }),
    ),
  }),
);

const allowedEntryKeys = new Set(["candidate", "rewrite"]);
const allowedCandidateKeys = new Set(["scenario", "citation"]);
const allowedRewriteKeys = new Set(["scenario", "citation", "kind", "result"]);

export type MergeEvidenceSummary = {
  readonly json: string;
  readonly merged: Record<string, Evidence>;
  readonly added: readonly string[];
  readonly updated: readonly string[];
  readonly unchanged: readonly string[];
  readonly greenRewriteCount: number;
};

export function isAllowedSurfacesKey(id: string): boolean {
  return (
    (id.startsWith("cli.") && !id.startsWith("cli.server.")) ||
    id.startsWith("electron.")
  );
}

export function assertAllowedSurfacesKey(id: string): void {
  if (!isAllowedSurfacesKey(id)) {
    throw new Error(
      `Refused evidence key "${id}": M7-1 Track 1 merger permits only non-server cli.* and electron.* keys (http.*, sse.*, and cli.server.* are forbidden).`,
    );
  }
}

function assertExactKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Error(`${label}: unexpected property "${key}"`);
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeCandidate(candidate: CandidateEvidence): CandidateEvidence {
  return {
    scenario: candidate.scenario,
    citation: candidate.citation,
  };
}

function normalizeRewrite(rewrite: RewriteEvidence): RewriteEvidence {
  return {
    scenario: rewrite.scenario,
    citation: rewrite.citation,
    kind: rewrite.kind,
    result: rewrite.result,
  };
}

export function normalizeEvidenceEntry(entry: Evidence): Evidence {
  return {
    ...(entry.candidate !== undefined
      ? { candidate: normalizeCandidate(entry.candidate) }
      : {}),
    ...(entry.rewrite !== undefined
      ? { rewrite: normalizeRewrite(entry.rewrite) }
      : {}),
  };
}

export function parseEvidenceFragment(
  jsonText: string,
  sourceLabel = "fragment",
  options?: { readonly preserveKeyOrder?: boolean },
): Record<string, Evidence> {
  const parsed: unknown = JSON.parse(jsonText);
  if (!isPlainObject(parsed)) {
    throw new Error(`${sourceLabel}: expected a top-level JSON object`);
  }
  const decoded = Schema.decodeUnknownSync(fragmentSchema)(parsed);
  const normalized: Record<string, Evidence> = {};

  for (const id of Object.keys(parsed).sort()) {
    const rawEntry = parsed[id];
    const decodedEntry = decoded[id];
    if (!isPlainObject(rawEntry) || decodedEntry === undefined) {
      throw new Error(`${sourceLabel}.${id}: entry must be an object`);
    }
    assertExactKeys(rawEntry, allowedEntryKeys, `${sourceLabel}.${id}`);
    if (
      decodedEntry.candidate === undefined &&
      decodedEntry.rewrite === undefined
    ) {
      throw new Error(
        `${sourceLabel}.${id}: entry must specify candidate and/or rewrite evidence`,
      );
    }
    if (decodedEntry.candidate !== undefined) {
      if (!isPlainObject(rawEntry.candidate)) {
        throw new Error(`${sourceLabel}.${id}.candidate: must be an object`);
      }
      assertExactKeys(
        rawEntry.candidate,
        allowedCandidateKeys,
        `${sourceLabel}.${id}.candidate`,
      );
      if (
        !decodedEntry.candidate.scenario.trim() ||
        !decodedEntry.candidate.citation.trim()
      ) {
        throw new Error(
          `${sourceLabel}.${id}.candidate: scenario and citation must be non-empty`,
        );
      }
    }
    if (decodedEntry.rewrite !== undefined) {
      if (!isPlainObject(rawEntry.rewrite)) {
        throw new Error(`${sourceLabel}.${id}.rewrite: must be an object`);
      }
      assertExactKeys(
        rawEntry.rewrite,
        allowedRewriteKeys,
        `${sourceLabel}.${id}.rewrite`,
      );
      if (
        !decodedEntry.rewrite.scenario.trim() ||
        !decodedEntry.rewrite.citation.trim()
      ) {
        throw new Error(
          `${sourceLabel}.${id}.rewrite: scenario and citation must be non-empty`,
        );
      }
    }
    normalized[id] = options?.preserveKeyOrder
      ? (rawEntry as Evidence)
      : normalizeEvidenceEntry(decodedEntry);
  }
  return normalized;
}

export function serializeEvidenceMap(
  map: Readonly<Record<string, Evidence>>,
  options?: { readonly preserveKeyOrder?: boolean },
): string {
  const ordered: Record<string, Evidence> = {};
  for (const id of Object.keys(map).sort()) {
    const entry = map[id];
    if (entry !== undefined) {
      ordered[id] = options?.preserveKeyOrder
        ? entry
        : normalizeEvidenceEntry(entry);
    }
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

export function mergeEvidenceMaps(
  base: Readonly<Record<string, Evidence>>,
  fragments: readonly Readonly<Record<string, Evidence>>[],
  rows: readonly Capability[] = loadInventory(),
): MergeEvidenceSummary {
  const rowAudit = auditFacts(
    rows.map(({ id }) => ({ id, value: "" })),
    [],
  );
  if (rowAudit.duplicates.expected.length > 0) {
    throw new Error(
      `Duplicate capability ids in inventory: ${rowAudit.duplicates.expected.join(", ")}`,
    );
  }

  const rowsById = new Map<string, Capability>(rows.map((r) => [r.id, r]));
  const merged: Record<string, Evidence> = {};
  for (const id of Object.keys(base).sort()) {
    const entry = base[id];
    if (entry !== undefined) merged[id] = entry;
  }

  const seenInFragments = new Map<string, string>();
  const added: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];

  for (const fragment of fragments) {
    for (const id of Object.keys(fragment).sort()) {
      assertAllowedSurfacesKey(id);
      const row = rowsById.get(id);
      if (!row) {
        throw new Error(`Unknown capability id in fragment: "${id}"`);
      }
      const patch = fragment[id];
      if (patch === undefined) continue;

      const patchSerialized = JSON.stringify(normalizeEvidenceEntry(patch));
      const priorPatch = seenInFragments.get(id);
      if (priorPatch !== undefined && priorPatch !== patchSerialized) {
        throw new Error(
          `Conflicting duplicate fragment entries for capability id "${id}"`,
        );
      }
      seenInFragments.set(id, patchSerialized);

      const previous = merged[id];
      const combined = normalizeEvidenceEntry({
        ...(patch.candidate !== undefined
          ? { candidate: patch.candidate }
          : previous?.candidate !== undefined
            ? { candidate: previous.candidate }
            : {}),
        ...(patch.rewrite !== undefined
          ? { rewrite: patch.rewrite }
          : previous?.rewrite !== undefined
            ? { rewrite: previous.rewrite }
            : {}),
      });

      withEvidence(row, combined);

      const previousSerialized =
        previous === undefined
          ? undefined
          : JSON.stringify(normalizeEvidenceEntry(previous));
      const nextSerialized = JSON.stringify(combined);
      if (previous === undefined) {
        if (priorPatch === undefined) added.push(id);
        merged[id] = combined;
      } else if (previousSerialized !== nextSerialized) {
        updated.push(id);
        merged[id] = combined;
      } else if (priorPatch === undefined) {
        unchanged.push(id);
      }
    }
  }

  const json = serializeEvidenceMap(merged, { preserveKeyOrder: true });
  const ledger = readLedger(rows, json);
  const greenRewriteCount = ledger.filter(
    (entry) => entry.proof === "green-rewrite",
  ).length;

  return {
    json,
    merged,
    added: added.sort(),
    updated: updated.sort(),
    unchanged: unchanged.sort(),
    greenRewriteCount,
  };
}

export function mergeEvidenceFiles(options: {
  readonly basePath: string;
  readonly fragmentPaths: readonly string[];
  readonly outPath?: string;
  readonly write?: boolean;
  readonly rows?: readonly Capability[];
}): MergeEvidenceSummary {
  const base = parseEvidenceFragment(
    readFileSync(options.basePath, "utf8"),
    options.basePath,
    { preserveKeyOrder: true },
  );
  const fragments = options.fragmentPaths.map((fragmentPath) =>
    parseEvidenceFragment(readFileSync(fragmentPath, "utf8"), fragmentPath),
  );
  const summary = mergeEvidenceMaps(base, fragments, options.rows);

  if (options.write) {
    const target = resolve(options.outPath ?? options.basePath);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    const temp = join(
      dirname(target),
      `.evidence-merge-${process.pid}-${Date.now()}.tmp`,
    );
    writeFileSync(temp, summary.json, { encoding: "utf8", flag: "wx" });
    try {
      renameSync(temp, target);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }
  return summary;
}

function parseCliArgs(argv: readonly string[]) {
  let basePath = fileURLToPath(
    new URL("../../ledger/evidence.json", import.meta.url),
  );
  let outPath: string | undefined;
  let write = false;
  const fragmentPaths: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--dry-run") {
      write = false;
    } else if (arg === "--write") {
      write = true;
    } else if (arg === "--base") {
      const value = argv[++i];
      if (!value) throw new Error("--base requires a file path");
      basePath = resolve(value);
    } else if (arg === "--out") {
      const value = argv[++i];
      if (!value) throw new Error("--out requires a file path");
      outPath = resolve(value);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      fragmentPaths.push(resolve(arg));
    }
  }
  if (fragmentPaths.length === 0) {
    throw new Error(
      "Usage: merge-evidence.ts [--base <path>] [--out <path>] [--write | --dry-run] <fragment.json...>",
    );
  }
  return {
    basePath,
    fragmentPaths,
    write,
    ...(outPath !== undefined ? { outPath } : {}),
  };
}

if (import.meta.main) {
  const args = parseCliArgs(process.argv.slice(2));
  const summary = mergeEvidenceFiles(args);
  console.log(
    JSON.stringify(
      {
        dryRun: !args.write,
        outPath: args.outPath ?? args.basePath,
        addedCount: summary.added.length,
        updatedCount: summary.updated.length,
        unchangedCount: summary.unchanged.length,
        totalEntries: Object.keys(summary.merged).length,
        greenRewriteCount: summary.greenRewriteCount,
      },
      null,
      2,
    ),
  );
}
