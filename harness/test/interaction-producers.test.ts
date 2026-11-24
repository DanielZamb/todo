import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";

// M6-8 part 3 (P2 8cab6b3d). The producer census: every budget row of the Diagnostics vocabulary (38 categories, 256 subtypes) is
// claimed by a producer in source, named as a gap with its owner, or excluded by an explicit decision. A claim names the host, the
// source file and how the pair is found:
//   pair       `inventory_id: "ID", subtype: "SUB"` written together in the file;
//   near       an exact snippet (a call or a ternary) that holds both literals, in the file;
//   var:<name> an exact snippet that passes the variable as the subtype, in the file, and an exact snippet in a file that bounds
//              the variable's values and holds the subtype;
//   command    the command's name, quoted, in `apps/cli/src/command-names.ts` (a CLI test keeps that list equal to the registered commands).
// Secondary non-literal producer sites for already-claimed rows live in `extra-sources.tsv`. Snippets are compared with every run of
// whitespace collapsed to one space. Both the gap count and excluded count are pinned: a new gap, an unowned gap, an excluded row
// without a decision ref, or a literal/non-literal producer without a claim fails, and closing a gap requires lowering the pin.
// This reads text and imports no app code (ADR-0010).

const root = fileURLToPath(new URL("../..", import.meta.url)).replace(
  /\/$/u,
  "",
);
const pinnedGaps = 178;
const pinnedExcluded = 2;
const header = [
  "inventory_id",
  "subtype",
  "status",
  "host",
  "source",
  "how",
  "snippet",
  "bound_source",
  "bound_snippet",
  "owner",
  "note",
] as const;
const extraHeader = [
  "inventory_id",
  "subtype",
  "source",
  "how",
  "snippet",
  "bound_source",
  "bound_snippet",
] as const;
const gapOwnerShape = /^(?:M\d-\d|[0-9a-f]{8})$/u;
const excludedOwnerShape = /^decision:[A-Za-z0-9-]+$/u;
const hosts = {
  "electron.renderer": ["apps/electron/src/", "apps/electron/desktop/"],
  cli: ["apps/cli/src/"],
} as const;
const scanDirs = Object.values(hosts)
  .flat()
  .map((prefix) => prefix.replace(/\/$/u, ""));

const literalPairPattern =
  /inventory_id:\s*["']([IC]\d\d)["'],?\s*subtype:\s*["']([^"']+)["']|subtype:\s*["']([^"']+)["'],?\s*inventory_id:\s*["']([IC]\d\d)["']/gu;
const nonLiteralForward =
  /inventory_id:\s*["']([IC]\d\d)["'],\s*subtype(?:\s*:(?!\s*["'][^"']*["']\s*[,}])|\s*(?=[,}]))/gu;
const nonLiteralReverse =
  /\bsubtype(?:\s*:(?!\s*["'][^"']*["']\s*,)[^,;(){}]+|\s*),\s*(?:[^;(){}]+,\s*)?inventory_id:\s*["']([IC]\d\d)["']/gu;

const text = (path: string) => readFileSync(join(root, path), "utf8");
const flat = (value: string) => value.replace(/\s+/gu, " ").trim();
const literal = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const isSource = (path: string) =>
  /\.(?:ts|tsx)$/u.test(path) && !/(?:^|\/)test\/|\.test\./u.test(path);

type Row = Record<(typeof header)[number], string>;
type ExtraRow = Record<(typeof extraHeader)[number], string>;
type Claim = Omit<Row, "status" | "owner" | "note">;
type NonLiteralSite = {
  readonly path: string;
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly context: string;
};

function parseTsv<const Columns extends readonly string[]>(
  path: string,
  columns: Columns,
): Record<Columns[number], string>[] {
  const lines = text(path)
    .split("\n")
    .filter((line) => line !== "");
  expect(lines[0]?.split("\t"), `${path} header`).toEqual([...columns]);
  return lines.slice(1).map((line, index) => {
    const cells = line.split("\t");
    expect(cells, `${path} line ${index + 2}`).toHaveLength(columns.length);
    return Object.fromEntries(
      columns.map((name, at) => [name, cells[at] as string]),
    ) as Record<Columns[number], string>;
  });
}

function vocabulary() {
  const source = text("packages/profiler/src/interaction-categories.ts");
  const body = source.slice(
    source.indexOf("export const interactionCategories"),
  );
  return [
    ...body.matchAll(
      /category\(\s*"([IC]\d\d)",\s*"[^"]+",\s*"[^"]+",\s*\[([\s\S]*?)\],?\s*\)/gu,
    ),
  ].flatMap(([, id, subtypes]) =>
    [...(subtypes ?? "").matchAll(/"([^"]+)"/gu)].map(
      ([, subtype]) => [id as string, subtype as string] as const,
    ),
  );
}

const key = (row: Pick<Row, "inventory_id" | "subtype">) =>
  `${row.inventory_id} ${row.subtype}`;

const rows: Row[] = parseTsv(
  "harness/fixtures/interaction-producers/census.tsv",
  header,
);
const extras: ExtraRow[] = parseTsv(
  "harness/fixtures/interaction-producers/extra-sources.tsv",
  extraHeader,
);
const claimed = rows.filter((row) => row.status === "claimed");
const gaps = rows.filter((row) => row.status === "gap");
const excluded = rows.filter((row) => row.status === "excluded");

function ownedCounts(subset: readonly Row[]) {
  const counts: Record<string, number> = {};
  for (const row of subset) counts[row.owner] = (counts[row.owner] ?? 0) + 1;
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

function nonLiteralProducers(content: string, path = ""): NonLiteralSite[] {
  const sites: NonLiteralSite[] = [];
  for (const pattern of [nonLiteralForward, nonLiteralReverse]) {
    pattern.lastIndex = 0;
    for (const match of content.matchAll(pattern)) {
      const start = match.index ?? 0;
      sites.push({
        path,
        id: match[1] as string,
        start,
        end: start + match[0].length,
        context: content.slice(start, start + 80),
      });
    }
  }
  return sites;
}

function occurrences(haystack: string, needle: string): number[] {
  const positions: number[] = [];
  if (needle === "") return positions;
  let from = 0;
  while (true) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    positions.push(at);
    from = at + 1;
  }
  return positions;
}

function claimSpans(claim: Claim, content: string, site: NonLiteralSite) {
  if (claim.source !== site.path || claim.inventory_id !== site.id)
    return false;
  const snippetFlat = flat(claim.snippet);
  return occurrences(content, snippetFlat).some(
    (pos) => pos <= site.start && site.end <= pos + snippetFlat.length,
  );
}

function verifyClaim(claim: Claim, label: string) {
  expect(isSource(claim.source), `${label} names a source file`).toBe(true);
  expect(
    hosts[claim.host as keyof typeof hosts].some((prefix) =>
      claim.source.startsWith(prefix),
    ),
    `${label} is in its host`,
  ).toBe(true);
  expect(existsSync(join(root, claim.source)), `${label} source exists`).toBe(
    true,
  );
  const source = text(claim.source);
  const sourceFlat = flat(source);
  const id = `inventory_id: "${claim.inventory_id}"`;
  const quoted = `"${claim.subtype}"`;
  if (claim.how === "pair") {
    expect(claim.snippet, label).toBe("-");
    expect(claim.bound_source, label).toBe("-");
    expect(claim.bound_snippet, label).toBe("-");
    const pair = new RegExp(
      `${literal(id)},?\\s*subtype:\\s*${literal(quoted)}|subtype:\\s*${literal(quoted)},?\\s*${literal(id)}`,
      "u",
    );
    expect(source, `${label} pair in ${claim.source}`).toMatch(pair);
  } else if (claim.how === "near") {
    expect(claim.bound_source, label).toBe("-");
    expect(claim.bound_snippet, label).toBe("-");
    expect(claim.snippet, label).toContain(id);
    expect(claim.snippet, label).toContain(quoted);
    const snippetFlat = flat(claim.snippet);
    expect(sourceFlat, `${label} snippet in ${claim.source}`).toContain(
      snippetFlat,
    );
    expect(
      nonLiteralProducers(snippetFlat).some(
        (site) => site.id === claim.inventory_id,
      ),
      `${label} snippet holds a non-literal producer`,
    ).toBe(true);
  } else if (claim.how.startsWith("var:")) {
    const name = claim.how.slice(4);
    expect(name, label).toMatch(/^[a-z][A-Za-z0-9]*$/u);
    const snippetFlat = flat(claim.snippet);
    expect(snippetFlat, label).toMatch(
      new RegExp(
        `(?:${literal(id)},\\s*subtype(?::\\s*${literal(name)}\\b|\\s*(?=[,}]))|subtype(?::\\s*${literal(name)}\\b|\\s*),\\s*(?:[^;(){}]+,\\s*)?${literal(id)})`,
        "u",
      ),
    );
    expect(
      nonLiteralProducers(snippetFlat).some(
        (site) => site.id === claim.inventory_id,
      ),
      `${label} snippet holds a non-literal producer`,
    ).toBe(true);
    expect(sourceFlat, `${label} call in ${claim.source}`).toContain(
      snippetFlat,
    );
    expect(
      isSource(claim.bound_source),
      `${label} bound is a source file`,
    ).toBe(true);
    expect(
      existsSync(join(root, claim.bound_source)),
      `${label} bound exists`,
    ).toBe(true);
    expect(claim.bound_snippet, `${label} bound holds the subtype`).toContain(
      quoted,
    );
    expect(claim.bound_snippet, `${label} bound names ${name}`).toMatch(
      new RegExp(`\\b${literal(name)}\\b`, "u"),
    );
    expect(
      flat(text(claim.bound_source)),
      `${label} bound in ${claim.bound_source}`,
    ).toContain(flat(claim.bound_snippet));
  } else {
    expect(claim.how, label).toBe("command");
    expect(claim.source, label).toBe("apps/cli/src/command-names.ts");
    expect(claim.snippet, label).toBe(`${quoted},`);
    expect(claim.bound_source, label).toBe("-");
    expect(claim.bound_snippet, label).toBe("-");
    expect(sourceFlat, `${label} in ${claim.source}`).toContain(claim.snippet);
  }
}

it("lists every budget row of the vocabulary once, and nothing else", () => {
  const expected = vocabulary();
  expect(expected).toHaveLength(256);
  expect(rows.map(key)).toEqual(expected.map(([id, sub]) => `${id} ${sub}`));
  expect(new Set(rows.map(key)).size).toBe(256);
});

it("is claimed, a named gap, or excluded by decision, row by row", () => {
  for (const row of rows) {
    expect(["claimed", "gap", "excluded"], key(row)).toContain(row.status);
    expect(Object.keys(hosts), key(row)).toContain(row.host);
    expect(row.host, key(row)).toBe(
      row.inventory_id.startsWith("C") ? "cli" : "electron.renderer",
    );
    for (const name of header)
      expect(row[name], `${key(row)} ${name}`).not.toBe("");
  }
  expect(claimed.length + gaps.length + excluded.length).toBe(256);
  for (const row of gaps) {
    expect(row.owner, `${key(row)} owner`).toMatch(gapOwnerShape);
    expect(row.note.length, `${key(row)} note`).toBeGreaterThan(8);
    for (const name of [
      "source",
      "how",
      "snippet",
      "bound_source",
      "bound_snippet",
    ] as const)
      expect(row[name], `${key(row)} ${name}`).toBe("-");
  }
  for (const row of excluded) {
    expect(row.owner, `${key(row)} owner`).toMatch(excludedOwnerShape);
    expect(row.note.length, `${key(row)} note`).toBeGreaterThan(8);
    for (const name of [
      "source",
      "how",
      "snippet",
      "bound_source",
      "bound_snippet",
    ] as const)
      expect(row[name], `${key(row)} ${name}`).toBe("-");
  }
  for (const row of claimed) {
    expect(row.owner, key(row)).toBe("-");
    expect(row.note, key(row)).toBe("-");
  }
});

it("backs every claim and extra source with its source", () => {
  const censusByKey = new Map(rows.map((row) => [key(row), row]));
  const seenClaimSites = new Set<string>();
  for (const row of claimed) {
    seenClaimSites.add(
      `${row.inventory_id} ${row.subtype} ${row.source} ${flat(row.snippet)}`,
    );
    verifyClaim(row, key(row));
  }
  for (const extra of extras) {
    for (const name of extraHeader)
      expect(extra[name], `${key(extra)} extra ${name}`).not.toBe("");
    const label = `${key(extra)} extra (${extra.source})`;
    const primary = censusByKey.get(key(extra));
    expect(primary, `${label} exists in vocabulary`).toBeDefined();
    expect(primary?.status, `${label} primary row is claimed`).toBe("claimed");
    expect(extra.how, `${label} is not a command claim`).not.toBe("command");
    const siteKey = `${extra.inventory_id} ${extra.subtype} ${extra.source} ${flat(extra.snippet)}`;
    expect(
      seenClaimSites.has(siteKey),
      `${label} duplicates an existing claim`,
    ).toBe(false);
    seenClaimSites.add(siteKey);
    verifyClaim({ ...extra, host: primary?.host ?? "" }, label);
  }
});

it("claims exactly the producers the source has, literal and non-literal", () => {
  const foundPairs = new Set<string>();
  const foundNonLiterals: NonLiteralSite[] = [];
  const contents = new Map<string, string>();
  for (const directory of scanDirs) {
    for (const file of readdirSync(join(root, directory), {
      recursive: true,
    })) {
      const path = `${directory}/${String(file).replace(/\\/gu, "/")}`;
      if (!isSource(path)) continue;
      const content = flat(text(path));
      contents.set(path, content);
      literalPairPattern.lastIndex = 0;
      for (const match of content.matchAll(literalPairPattern)) {
        const id = (match[1] ?? match[4]) as string;
        const subtype = (match[2] ?? match[3]) as string;
        foundPairs.add(`${id} ${subtype}`);
      }
      foundNonLiterals.push(...nonLiteralProducers(content, path));
    }
  }
  const censusByKey = new Map(rows.map((row) => [key(row), row]));
  const allClaims: Claim[] = [
    ...claimed,
    ...extras.map((extra) => ({
      ...extra,
      host: censusByKey.get(key(extra))?.host ?? "",
    })),
  ];

  const pairs = new Set(
    allClaims.filter((claim) => claim.how === "pair").map(key),
  );
  expect([...foundPairs].filter((pair) => !pairs.has(pair)).sort()).toEqual([]);
  expect([...pairs].filter((pair) => !foundPairs.has(pair)).sort()).toEqual([]);

  const nonLiteralClaims = allClaims.filter(
    (claim) => claim.how === "near" || claim.how.startsWith("var:"),
  );
  const uncoveredNonLiterals = foundNonLiterals
    .filter(
      (site) =>
        !nonLiteralClaims.some((claim) =>
          claimSpans(claim, contents.get(claim.source) ?? "", site),
        ),
    )
    .map((site) => `${site.path} ${site.id}: ${site.context}`);
  expect(uncoveredNonLiterals.sort()).toEqual([]);

  const staleNonLiterals = nonLiteralClaims
    .filter(
      (claim) =>
        !foundNonLiterals.some((site) =>
          claimSpans(claim, contents.get(claim.source) ?? "", site),
        ),
    )
    .map((claim) => `${key(claim)} (${claim.source})`);
  expect(staleNonLiterals.sort()).toEqual([]);

  const names = [
    ...text("apps/cli/src/command-names.ts").matchAll(/^\s+"([^"]+)",$/gmu),
  ].map(([, name]) => name);
  const commands = claimed.filter((row) => row.how === "command");
  expect(commands.map((row) => row.subtype).sort()).toEqual([...names].sort());
});

it("pins the gaps: they can only go down", () => {
  // A gap that closes moves its row to `claimed`; lower the pin in the same change, and the owner counts below say what closed.
  expect(gaps.length, `gaps by owner: ${ownedCounts(gaps)}`).toBe(pinnedGaps);
});

it("pins the excluded rows", () => {
  expect(excluded.length, `excluded by owner: ${ownedCounts(excluded)}`).toBe(
    pinnedExcluded,
  );
});
