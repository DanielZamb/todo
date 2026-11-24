import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";

// P1 6994253f. Server-to-Surface Coverage Matrix: every declared contract operation (HttpApiEndpoint in TodoApi +
// ProvisioningRequest in provisioning.ts) is audited across client-core, CLI, and Electron, and every server handler,
// raw server route, and client HTTP/SSE/socket caller is checked in both directions.
// This reads text and imports no app code (ADR-0010).

const root = fileURLToPath(new URL("../..", import.meta.url)).replace(
  /\/$/u,
  "",
);

const pinnedGapsBySurface = {
  "client-core": 1,
  cli: 26,
  electron: 29,
} as const;
const pinnedExcludedBySurface = {
  "client-core": 0,
  cli: 5,
  electron: 8,
} as const;

const matrixHeader = [
  "operation_id",
  "transport",
  "method",
  "path",
  "surface",
  "status",
  "how",
  "source",
  "snippet",
  "entry_source",
  "entry_snippet",
  "owner",
  "note",
] as const;

const internalHeader = [
  "operation_id",
  "surface",
  "kind",
  "source",
  "snippet",
  "note",
] as const;

const surfaces = ["client-core", "cli", "electron"] as const;
type Surface = (typeof surfaces)[number];
type MatrixRow = Record<(typeof matrixHeader)[number], string>;
type InternalRow = Record<(typeof internalHeader)[number], string>;

type ContractOp = {
  readonly operation_id: string;
  readonly transport: "http" | "unix-socket";
  readonly method: string;
  readonly path: string;
};

const surfaceDirs: Record<Surface, readonly string[]> = {
  "client-core": ["packages/client-core/src/"],
  cli: ["apps/cli/src/"],
  electron: ["apps/electron/src/", "apps/electron/desktop/"],
};

const gapOwnerShape = /^(?:M\d-\d|[0-9a-f]{8})$/u;
const excludedOwnerShape = /^decision:[A-Za-z0-9-]+$/u;

const allowedRawServerRoutes = ["GET /openapi.json"] as const;

const allowedFetchFiles = new Set(["packages/client-core/src/http.ts"]);
const allowedNodeHttpFiles = new Set(["apps/electron/desktop/http-send.ts"]);
const allowedSocketFiles = new Set([
  "apps/cli/src/unix-exchange.ts",
  "apps/electron/desktop/unix-exchange.ts",
]);
const allowedHttpPathFiles = new Set([
  "packages/client-core/src/http.ts",
  "packages/client-core/src/patch-feed.ts",
  "packages/client-core/src/operation-read.ts",
]);
const telemetryClassifierFile = "packages/client-core/src/route-operation.ts";

const text = (path: string) => readFileSync(join(root, path), "utf8");
const flat = (value: string) => value.replace(/\s+/gu, " ").trim();
const literal = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const isSource = (path: string) =>
  /\.(?:ts|tsx)$/u.test(path) && !/(?:^|\/)test\/|\.test\./u.test(path);

function listSources(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true })
    .map((entry) => `${dir}/${String(entry).replace(/\\/gu, "/")}`)
    .filter(isSource)
    .sort();
}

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

function normalizePath(path: string) {
  return path.replace(/:([A-Za-z0-9_]+)/gu, "{$1}");
}

function extractContractOps(): {
  readonly ops: ContractOp[];
  readonly orphanHttpFiles: string[];
  readonly extraSocketFiles: string[];
} {
  const apiSource = text("packages/contract/src/api.ts");
  const addMatch = /\.add\(([^)]+)\)/u.exec(apiSource);
  expect(addMatch, "TodoApi.add(...) in api.ts").not.toBeNull();
  const groupOrder = (addMatch?.[1] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const importSources = new Map<string, string>();
  for (const m of apiSource.matchAll(
    /import\s*\{([^}]+)\}\s*from\s*"\.\/(http\/[^"]+)";/gu,
  )) {
    const file = `packages/contract/src/${m[2]}`;
    for (const sym of (m[1] ?? "").split(",").map((s) => s.trim())) {
      if (sym) importSources.set(sym, file);
    }
  }

  const httpFiles = listSources("packages/contract/src/http");
  const allContractFiles = listSources("packages/contract/src");
  const definedGroups: string[] = [];
  for (const file of httpFiles) {
    const src = text(file);
    for (const m of src.matchAll(
      /export const ([A-Za-z0-9_]+)\s*=\s*HttpApiGroup\.make\(/gu,
    )) {
      definedGroups.push(m[1] as string);
    }
  }
  expect(
    [...definedGroups].sort(),
    "every HttpApiGroup in packages/contract/src/http/ must be registered on TodoApi",
  ).toEqual([...groupOrder].sort());
  const totalDeclaredGroups = allContractFiles.reduce(
    (sum, file) =>
      sum + [...text(file).matchAll(/HttpApiGroup\.make\(/gu)].length,
    0,
  );
  expect(
    totalDeclaredGroups,
    "orphan HttpApiGroup.make outside registered TodoApi groups",
  ).toBe(groupOrder.length);

  const namedEndpoints = new Map<
    string,
    { readonly method: string; readonly name: string; readonly path: string }
  >();
  for (const file of httpFiles) {
    const src = text(file);
    for (const m of src.matchAll(
      /export const ([A-Za-z0-9_]+)\s*=\s*HttpApiEndpoint\.(get|post|patch|put|delete)\(\s*"([^"]+)",\s*"([^"]+)"/gu,
    )) {
      namedEndpoints.set(m[1] as string, {
        method: (m[2] as string).toUpperCase(),
        name: m[3] as string,
        path: normalizePath(m[4] as string),
      });
    }
  }

  const httpOps: ContractOp[] = [];
  const accountedHttpEndpointCount = new Map<string, number>();

  for (const sym of groupOrder) {
    const file = importSources.get(sym);
    expect(file, `import file for ${sym}`).toBeDefined();
    const src = text(file as string);
    const declPattern = new RegExp(
      `export const ${sym}\\s*=\\s*HttpApiGroup\\.make\\("([^"]+)"\\)`,
      "u",
    );
    const decl = declPattern.exec(src);
    expect(decl, `group declaration for ${sym} in ${file}`).not.toBeNull();
    const groupName = decl?.[1] as string;
    const afterDecl = src.slice((decl?.index ?? 0) + (decl?.[0].length ?? 0));
    const nextExport = /\nexport (?:const|class)\b/u.exec(afterDecl);
    const groupBody = nextExport
      ? afterDecl.slice(0, nextExport.index)
      : afterDecl;

    const addCall = /\.add\(([\s\S]*)\)/u.exec(groupBody);
    expect(addCall, `${sym}.add(...)`).not.toBeNull();
    const addArgs = addCall?.[1] ?? "";

    const matches: {
      readonly index: number;
      readonly method: string;
      readonly name: string;
      readonly path: string;
    }[] = [];

    for (const m of addArgs.matchAll(
      /HttpApiEndpoint\.(get|post|patch|put|delete)\(\s*"([^"]+)",\s*"([^"]+)"/gu,
    )) {
      matches.push({
        index: m.index ?? 0,
        method: (m[1] as string).toUpperCase(),
        name: m[2] as string,
        path: normalizePath(m[3] as string),
      });
    }
    for (const [varName, ep] of namedEndpoints) {
      for (const m of addArgs.matchAll(
        new RegExp(`\\b${literal(varName)}\\b`, "gu"),
      )) {
        matches.push({ index: m.index ?? 0, ...ep });
      }
    }
    matches.sort((a, b) => a.index - b.index);
    for (const ep of matches) {
      httpOps.push({
        operation_id: `${groupName}.${ep.name}`,
        transport: "http",
        method: ep.method,
        path: ep.path,
      });
      accountedHttpEndpointCount.set(
        file as string,
        (accountedHttpEndpointCount.get(file as string) ?? 0) + 1,
      );
    }
  }

  // Ensure no orphan HttpApiEndpoint exists anywhere in packages/contract/src outside TodoApi.
  const totalDeclaredEndpoints = allContractFiles.reduce(
    (sum, file) => sum + [...text(file).matchAll(/HttpApiEndpoint\./gu)].length,
    0,
  );
  expect(
    httpOps.length,
    "orphan HttpApiEndpoint in packages/contract/src",
  ).toBe(totalDeclaredEndpoints);

  const orphanHttpFiles = httpFiles.filter(
    (f) =>
      text(f).includes("HttpApiEndpoint.") &&
      !accountedHttpEndpointCount.has(f) &&
      !/^(?:packages\/contract\/src\/http\/(?:profiles|catalog)\.ts)$/u.test(f),
  );

  // Extract ProvisioningRequest members in declaration order from packages/contract/src/provisioning.ts
  const provFile = "packages/contract/src/provisioning.ts";
  const provSrc = text(provFile);
  const provUnion =
    /export const ProvisioningRequest\s*=\s*Schema\.Union\(\[([\s\S]*?)\]\);/u.exec(
      provSrc,
    );
  expect(provUnion, "ProvisioningRequest union").not.toBeNull();
  const provNamed = new Map<string, string>();
  for (const m of provSrc.matchAll(
    /export const ([A-Za-z0-9_]+)\s*=\s*Schema\.Struct\(\{\s*kind:\s*Schema\.Literal\("([^"]+)"\)/gu,
  )) {
    provNamed.set(m[1] as string, m[2] as string);
  }
  const provOps: ContractOp[] = [];
  const unionBody = provUnion?.[1] ?? "";
  const provMatches: { readonly index: number; readonly kind: string }[] = [];
  for (const m of unionBody.matchAll(
    /Schema\.Struct\(\{\s*kind:\s*Schema\.Literal\("([^"]+)"\)/gu,
  )) {
    provMatches.push({ index: m.index ?? 0, kind: m[1] as string });
  }
  for (const [sym, kind] of provNamed) {
    for (const m of unionBody.matchAll(
      new RegExp(`\\b${literal(sym)}\\b`, "gu"),
    )) {
      provMatches.push({ index: m.index ?? 0, kind });
    }
  }
  provMatches.sort((a, b) => a.index - b.index);
  for (const { kind } of provMatches) {
    provOps.push({
      operation_id: `provisioning.${kind}`,
      transport: "unix-socket",
      method: "SOCKET",
      path: kind,
    });
  }

  const extraSocketFiles = allContractFiles.filter(
    (f) =>
      f !== provFile &&
      /provisioningSocketPath|encodeProvisioningFrame|Socket/u.test(text(f)),
  );

  return {
    ops: [...httpOps, ...provOps],
    orphanHttpFiles,
    extraSocketFiles,
  };
}

function reachableFiles(entryFile: string): Set<string> {
  const visited = new Set<string>();
  const queue = [entryFile];
  const specPattern =
    /(?:import|export)\s[^"'`]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/gu;
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (visited.has(file)) continue;
    visited.add(file);
    const content = text(file);
    const base = dirname(file);
    for (const m of content.matchAll(specPattern)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (!spec?.startsWith(".")) continue;
      let resolved = normalize(join(base, spec)).replace(/\\/gu, "/");
      if (!/\.(?:ts|tsx)$/u.test(resolved)) {
        if (existsSync(join(root, `${resolved}.ts`)))
          resolved = `${resolved}.ts`;
        else if (existsSync(join(root, `${resolved}.tsx`)))
          resolved = `${resolved}.tsx`;
      }
      if (
        isSource(resolved) &&
        existsSync(join(root, resolved)) &&
        !visited.has(resolved)
      ) {
        queue.push(resolved);
      }
    }
  }
  return visited;
}

function findEnclosingStubContext(contentFlat: string, snippetFlat: string) {
  const idx = contentFlat.indexOf(snippetFlat);
  if (idx === -1) return "";
  // For JSX entry_source, scan backward to nearest interactive component open tag (<Button, <MenuItem, <DialogTrigger, <Checkbox, <form)
  // or object literal opener `{ id:` and forward to its matching closing tag / `}` without crossing sibling components.
  const openTagMatch = [
    ...contentFlat
      .slice(Math.max(0, idx - 500), idx + snippetFlat.length)
      .matchAll(/<(Button|MenuItem|DialogTrigger|Checkbox|form)\b|\{\s*id:/gu),
  ].at(-1);
  if (openTagMatch && openTagMatch.index !== undefined) {
    const start = Math.max(0, idx - 500) + openTagMatch.index;
    const tagName = openTagMatch[1];
    if (tagName) {
      const closeTag = contentFlat.indexOf(`</${tagName}>`, idx);
      const nextSameOpen = contentFlat.indexOf(`<${tagName}`, idx + 1);
      const end =
        closeTag !== -1 && (nextSameOpen === -1 || closeTag < nextSameOpen)
          ? closeTag + tagName.length + 3
          : Math.min(contentFlat.length, idx + snippetFlat.length + 250);
      return contentFlat.slice(start, end);
    }
    const closeBrace = contentFlat.indexOf("}", idx + snippetFlat.length);
    const end =
      closeBrace !== -1
        ? closeBrace + 1
        : Math.min(contentFlat.length, idx + snippetFlat.length + 200);
    return contentFlat.slice(start, end);
  }
  return contentFlat.slice(
    Math.max(0, idx - 250),
    Math.min(contentFlat.length, idx + snippetFlat.length + 250),
  );
}

function extractApiOpFromSnippet(snippet: string): string | undefined {
  const m = /\bapi\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\s*\(/u.exec(snippet);
  return m ? `${m[1]}.${m[2]}` : undefined;
}

const rows: MatrixRow[] = parseTsv(
  "harness/fixtures/surface-coverage/matrix.tsv",
  matrixHeader,
);
const internals: InternalRow[] = parseTsv(
  "harness/fixtures/surface-coverage/internal-callers.tsv",
  internalHeader,
);
const matrixKey = (r: Pick<MatrixRow, "operation_id" | "surface">) =>
  `${r.operation_id} @ ${r.surface}`;

function countsBySurface(subset: readonly MatrixRow[]) {
  const counts: Record<Surface, number> = {
    "client-core": 0,
    cli: 0,
    electron: 0,
  };
  for (const row of subset) counts[row.surface as Surface]++;
  return counts;
}

function ownedCounts(subset: readonly MatrixRow[]) {
  const counts: Record<string, number> = {};
  for (const row of subset)
    counts[`${row.surface}:${row.owner}`] =
      (counts[`${row.surface}:${row.owner}`] ?? 0) + 1;
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

it("lists every contract HTTP and provisioning operation across all three surfaces, matching OpenAPI", () => {
  const { ops, orphanHttpFiles, extraSocketFiles } = extractContractOps();
  expect(orphanHttpFiles).toEqual([]);
  expect(extraSocketFiles).toEqual([]);

  const openapi = JSON.parse(text("packages/contract/openapi.json")) as {
    paths: Record<string, Record<string, { operationId?: string }>>;
  };
  const openApiSet = new Set<string>();
  for (const [path, methods] of Object.entries(openapi.paths)) {
    for (const [method, spec] of Object.entries(methods)) {
      if (
        !["get", "post", "put", "patch", "delete", "head", "options"].includes(
          method.toLowerCase(),
        )
      )
        continue;
      openApiSet.add(
        `${spec.operationId ?? ""} ${method.toUpperCase()} ${path}`,
      );
    }
  }
  const parsedHttpSet = new Set(
    ops
      .filter((op) => op.transport === "http")
      .map((op) => `${op.operation_id} ${op.method} ${op.path}`),
  );
  expect([...parsedHttpSet].sort()).toEqual([...openApiSet].sort());

  const expectedRows = ops.flatMap((op) =>
    surfaces.map((surface) => ({ ...op, surface })),
  );
  expect(rows).toHaveLength(expectedRows.length);
  expect(
    rows.map((r) => [r.operation_id, r.transport, r.method, r.path, r.surface]),
  ).toEqual(
    expectedRows.map((e) => [
      e.operation_id,
      e.transport,
      e.method,
      e.path,
      e.surface,
    ]),
  );
  expect(new Set(rows.map(matrixKey)).size).toBe(rows.length);
});

it("wires every declared contract operation on the server and allows only GET /openapi.json outside TodoApi", () => {
  const { ops } = extractContractOps();
  const serverFiles = listSources("apps/server/src");
  const serverAll = serverFiles.map(text).join("\n");

  const groupBodies = new Map<string, string[]>();
  for (const file of serverFiles) {
    const src = text(file);
    const groupStarts = [
      ...src.matchAll(/HttpApiBuilder\.group\(\s*TodoApi,\s*"([^"]+)"/gu),
    ];
    for (let i = 0; i < groupStarts.length; i++) {
      const m = groupStarts[i];
      if (!m) continue;
      const start = m.index ?? 0;
      const next = groupStarts[i + 1]?.index ?? src.length;
      const layerEnd = src.indexOf("HttpApiBuilder.layer(", start);
      const end = layerEnd !== -1 && layerEnd < next ? layerEnd : next;
      const groupName = m[1] as string;
      const list = groupBodies.get(groupName) ?? [];
      list.push(src.slice(start, end));
      groupBodies.set(groupName, list);
    }
  }

  for (const op of ops) {
    if (op.transport === "http") {
      const [group, name] = op.operation_id.split(".") as [string, string];
      const groupSlice = (groupBodies.get(group) ?? []).join("\n");
      const hasHandler =
        new RegExp(`handle(?:Raw)?\\(\\s*"${literal(name)}"`, "u").test(
          groupSlice,
        ) ||
        new RegExp(`\\b${literal(name)}:\\s*\\w+Handler\\(`, "u").test(
          groupSlice,
        ) ||
        new RegExp(
          `HttpApiBuilder\\.handler\\(\\s*TodoApi,\\s*"${literal(group)}",\\s*"${literal(name)}"`,
          "u",
        ).test(serverAll);
      expect(hasHandler, `server handler for ${op.operation_id}`).toBe(true);
    } else {
      const listener = text("apps/server/src/provisioning/listener.ts");
      const runtime = text("apps/server/src/provisioning/runtime.ts");
      if (op.path === "endpoint") {
        expect(listener, op.operation_id).toContain(
          'request.kind === "endpoint"',
        );
      } else if (op.path === "reset-passphrase") {
        expect(runtime, op.operation_id).toContain(
          'request.kind === "reset-passphrase"',
        );
      } else {
        expect(op.path, op.operation_id).toBe("init");
        expect(runtime, op.operation_id).toContain(
          "initializeOwnerAndProfile(",
        );
      }
    }
  }

  const rawRoutes: string[] = [];
  for (const file of serverFiles) {
    const content = text(file);
    for (const m of content.matchAll(/HttpRouter\.add\s*\(/gu)) {
      const after = flat(content.slice(m.index ?? 0, (m.index ?? 0) + 120));
      const lit = /^HttpRouter\.add\(\s*"([^"]+)",\s*"([^"]+)"/u.exec(after);
      expect(
        lit,
        `non-literal HttpRouter.add in ${file}: ${after}`,
      ).not.toBeNull();
      rawRoutes.push(`${lit?.[1]} ${lit?.[2]}`);
    }
  }
  expect(rawRoutes.sort()).toEqual([...allowedRawServerRoutes].sort());
});

it("classifies every surface row as covered, owned gap, or excluded by decision", () => {
  for (const row of rows) {
    for (const col of matrixHeader) {
      expect(row[col], `${matrixKey(row)} ${col}`).not.toBe("");
    }
    expect(["covered", "gap", "excluded"], matrixKey(row)).toContain(
      row.status,
    );
    if (row.status === "covered") {
      expect(row.owner, matrixKey(row)).toBe("-");
      expect(row.note, matrixKey(row)).toBe("-");
      expect(row.how, matrixKey(row)).not.toBe("-");
      expect(row.source, matrixKey(row)).not.toBe("-");
      expect(row.snippet, matrixKey(row)).not.toBe("-");
      expect(row.entry_source, matrixKey(row)).not.toBe("-");
      expect(row.entry_snippet, matrixKey(row)).not.toBe("-");
    } else {
      const shape = row.status === "gap" ? gapOwnerShape : excludedOwnerShape;
      expect(row.owner, `${matrixKey(row)} owner`).toMatch(shape);
      expect(row.note.length, `${matrixKey(row)} note`).toBeGreaterThan(8);
      for (const col of [
        "how",
        "source",
        "snippet",
        "entry_source",
        "entry_snippet",
      ] as const) {
        expect(row[col], `${matrixKey(row)} ${col}`).toBe("-");
      }
    }
  }
});

it("backs every covered row and internal caller with reachable, non-stub source", () => {
  const cliReachable = reachableFiles("apps/cli/src/program.ts");
  const electronUiReachable = reachableFiles("apps/electron/src/App.tsx");
  const electronDesktopReachable = reachableFiles(
    "apps/electron/desktop/main.ts",
  );
  const cliCommands = new Set(
    [
      ...text("apps/cli/src/command-names.ts").matchAll(/^\s+"([^"]+)",$/gmu),
    ].map(([, name]) => name),
  );

  for (const row of rows.filter((r) => r.status === "covered")) {
    const label = matrixKey(row);
    const surface = row.surface as Surface;
    for (const field of [row.source, row.entry_source]) {
      expect(isSource(field), `${label} source ${field}`).toBe(true);
      expect(
        surfaceDirs[surface].some((prefix) => field.startsWith(prefix)),
        `${label} ${field} belongs to ${surface}`,
      ).toBe(true);
      expect(existsSync(join(root, field)), `${label} exists ${field}`).toBe(
        true,
      );
    }

    const srcFlat = flat(text(row.source));
    const entryFlat = flat(text(row.entry_source));
    expect(srcFlat, `${label} snippet in ${row.source}`).toContain(
      flat(row.snippet),
    );
    expect(
      entryFlat,
      `${label} entry_snippet in ${row.entry_source}`,
    ).toContain(flat(row.entry_snippet));

    if (surface === "client-core") {
      if (row.how === "proxy") {
        expect(row.transport, `${label} proxy only for http`).toBe("http");
        expect(row.operation_id, `${label} proxy not SSE`).not.toMatch(
          /\.stream$/u,
        );
        expect(row.source, label).toBe("packages/client-core/src/http.ts");
        expect(row.snippet, label).toBe("HttpApiClient.makeWith(TodoApi,");
        expect(srcFlat, `${label} typed client ForApi`).toContain(
          "HttpApiClient.ForApi<typeof TodoApi, ClientFailure>",
        );
      } else {
        expect(row.how, label).toBe("direct");
        if (row.operation_id === "system.health") {
          expect(row.snippet, label).toContain("api.system.health()");
        } else if (row.transport === "unix-socket") {
          expect(row.snippet, label).toContain(`"${row.path}"`);
        } else {
          expect(row.snippet, label).toMatch(
            new RegExp(
              `^${literal(row.path).replace("\\{profile\\}", "\\$\\{[^}]+\\}")}$`,
              "u",
            ),
          );
        }
      }
    } else if (surface === "cli") {
      expect(
        cliReachable.has(row.source),
        `${label} ${row.source} reachable from program.ts`,
      ).toBe(true);
      expect(
        cliReachable.has(row.entry_source),
        `${label} ${row.entry_source} reachable from program.ts`,
      ).toBe(true);
      if (row.how === "lifecycle") {
        expect(row.source, label).toBe("apps/cli/src/server-host.ts");
      } else {
        expect(row.how, label).toMatch(/^command:[a-z0-9.-]+$/u);
        const cmd = row.how.slice("command:".length);
        expect(
          cliCommands.has(cmd),
          `${label} registered CLI command ${cmd}`,
        ).toBe(true);
      }
      const apiOp = extractApiOpFromSnippet(row.snippet);
      if (apiOp) expect(apiOp, label).toBe(row.operation_id);
    } else {
      if (row.how === "lifecycle") {
        expect(
          electronDesktopReachable.has(row.source),
          `${label} ${row.source} reachable from desktop/main.ts`,
        ).toBe(true);
        expect(
          electronDesktopReachable.has(row.entry_source),
          `${label} ${row.entry_source} reachable from desktop/main.ts`,
        ).toBe(true);
      } else {
        expect(row.how, label).toBe("ui");
        expect(
          electronUiReachable.has(row.source),
          `${label} ${row.source} reachable from App.tsx`,
        ).toBe(true);
        expect(
          electronUiReachable.has(row.entry_source),
          `${label} ${row.entry_source} reachable from App.tsx`,
        ).toBe(true);
        const stubContext = findEnclosingStubContext(
          entryFlat,
          flat(row.entry_snippet),
        );
        expect(
          stubContext,
          `${label} disabled UI stub in ${row.entry_source}`,
        ).not.toMatch(
          /disabled:\s*true|disabled=\{true\}|aria-disabled=["']true["']|aria-disabled=\{true\}|Not available yet|unavailable in Electron/u,
        );
      }
      const apiOp = extractApiOpFromSnippet(row.snippet);
      if (apiOp) expect(apiOp, label).toBe(row.operation_id);
    }
  }

  const matrixByKey = new Map(rows.map((r) => [matrixKey(r), r]));
  const seenSites = new Set(
    rows
      .filter((r) => r.status === "covered")
      .map(
        (r) => `${r.operation_id}|${r.surface}|${r.source}|${flat(r.snippet)}`,
      ),
  );
  for (const row of internals) {
    for (const col of internalHeader) {
      expect(row[col], `internal ${row.operation_id} ${col}`).not.toBe("");
    }
    const label = `internal ${row.operation_id} @ ${row.surface} (${row.source})`;
    const primary = matrixByKey.get(`${row.operation_id} @ ${row.surface}`);
    expect(primary, `${label} exists in matrix.tsv`).toBeDefined();
    expect(["secondary", "internal"], label).toContain(row.kind);
    if (row.kind === "secondary") {
      expect(primary?.status, `${label} primary is covered`).toBe("covered");
    } else {
      expect(primary?.status, `${label} primary is gap`).toBe("gap");
    }
    const surface = row.surface as Surface;
    expect(
      surfaceDirs[surface].some((prefix) => row.source.startsWith(prefix)),
      label,
    ).toBe(true);
    expect(existsSync(join(root, row.source)), label).toBe(true);
    expect(flat(text(row.source)), label).toContain(flat(row.snippet));
    if (surface === "cli") {
      expect(cliReachable.has(row.source), `${label} reachable`).toBe(true);
    } else if (surface === "electron") {
      expect(
        electronUiReachable.has(row.source) ||
          electronDesktopReachable.has(row.source),
        `${label} reachable`,
      ).toBe(true);
    }
    const apiOp = extractApiOpFromSnippet(row.snippet);
    if (apiOp) expect(apiOp, label).toBe(row.operation_id);
    const siteKey = `${row.operation_id}|${row.surface}|${row.source}|${flat(row.snippet)}`;
    expect(seenSites.has(siteKey), `${label} duplicates primary/internal`).toBe(
      false,
    );
    seenSites.add(siteKey);
  }
});

it("accounts for every client API, SSE, provisioning, and raw transport call in reverse direction", () => {
  const { ops } = extractContractOps();
  const validHttpOps = new Set(
    ops.filter((o) => o.transport === "http").map((o) => o.operation_id),
  );
  const claimedApiSites = new Set<string>();
  const claimedNonApiSites = new Set<string>();

  for (const row of rows.filter((r) => r.status === "covered")) {
    const op = extractApiOpFromSnippet(row.snippet);
    if (op) claimedApiSites.add(`${row.surface}|${row.source}|${op}`);
    else if (
      row.how !== "proxy" &&
      /(?:kind:\s*["']|local\.|client\.(?:discover|syncProfile|reconnectProfile)|scope\.(?:patches|operation)|\/(?:events|patches))/u.test(
        row.snippet,
      )
    ) {
      claimedNonApiSites.add(
        `${row.surface}|${row.source}|${row.operation_id}`,
      );
    }
  }
  for (const row of internals) {
    const op = extractApiOpFromSnippet(row.snippet);
    if (op) claimedApiSites.add(`${row.surface}|${row.source}|${op}`);
    else
      claimedNonApiSites.add(
        `${row.surface}|${row.source}|${row.operation_id}`,
      );
  }

  const foundApiSites = new Set<string>();
  const foundNonApiSites = new Set<string>();

  for (const surface of surfaces) {
    for (const dir of surfaceDirs[surface].map((d) => d.replace(/\/$/u, ""))) {
      for (const file of listSources(dir)) {
        const content = text(file);

        for (const m of content.matchAll(
          /\bapi\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\s*\(/gu,
        )) {
          const opId = `${m[1]}.${m[2]}`;
          expect(
            validHttpOps.has(opId),
            `${file} calls undeclared contract op ${opId}`,
          ).toBe(true);
          foundApiSites.add(`${surface}|${file}|${opId}`);
        }

        if (file !== telemetryClassifierFile) {
          if (/\bfetch\s*\(/u.test(content)) {
            expect(
              allowedFetchFiles.has(file),
              `unexpected fetch() in ${file}`,
            ).toBe(true);
          }
          if (/from\s+["']node:http["']/u.test(content)) {
            expect(
              allowedNodeHttpFiles.has(file),
              `unexpected node:http in ${file}`,
            ).toBe(true);
          }
          if (/(?:createConnection|net\.connect)\s*\(/u.test(content)) {
            expect(
              allowedSocketFiles.has(file),
              `unexpected socket connection in ${file}`,
            ).toBe(true);
          }
          if (
            /["'`]\/(?:profiles\/|auth\/|snapshots(?:\/|["'`])|health["'`]|tasks\/|openapi\.json["'`])/u.test(
              content,
            )
          ) {
            expect(
              allowedHttpPathFiles.has(file),
              `unexpected raw HTTP route path literal in ${file}`,
            ).toBe(true);
          }
        } else {
          expect(content, telemetryClassifierFile).not.toMatch(
            /\bfetch\s*\(|from\s+["']node:http["']|createConnection/u,
          );
        }

        if (surface === "client-core") {
          for (const m of content.matchAll(
            /kind:\s*["'](init|endpoint|reset-passphrase)["']/gu,
          )) {
            foundNonApiSites.add(`${surface}|${file}|provisioning.${m[1]}`);
          }
          if (
            file !== telemetryClassifierFile &&
            /\/profiles\/[^"'`]+\/events\b/u.test(content)
          ) {
            foundNonApiSites.add(`${surface}|${file}|changes.stream`);
          }
          if (
            file !== telemetryClassifierFile &&
            /\/profiles\/[^"'`]+\/patches\b/u.test(content)
          ) {
            foundNonApiSites.add(`${surface}|${file}|patches.stream`);
          }
        } else {
          if (
            /\blocal\.initialize\s*\(|\bclient\.initialize\s*\(/u.test(content)
          )
            foundNonApiSites.add(`${surface}|${file}|provisioning.init`);
          if (
            /\blocal\.resetPassphrase\s*\(|\bclient\.resetPassphrase\s*\(/u.test(
              content,
            )
          )
            foundNonApiSites.add(
              `${surface}|${file}|provisioning.reset-passphrase`,
            );
          if (/\bclient\.discover\s*\(/u.test(content))
            foundNonApiSites.add(`${surface}|${file}|provisioning.endpoint`);
          if (
            file === "apps/cli/src/server-host.ts" &&
            /\blocal\.connect\s*\(/u.test(content)
          ) {
            foundNonApiSites.add(`${surface}|${file}|system.health`);
            foundNonApiSites.add(`${surface}|${file}|provisioning.endpoint`);
          }
          if (
            /\b(?:client|connection\.data|next\.data)\.(?:syncProfile|reconnectProfile)\s*\(/u.test(
              content,
            ) ||
            /\bscope\.patches\s*\(/u.test(content)
          )
            foundNonApiSites.add(`${surface}|${file}|patches.stream`);
          if (/\bscope\.operation\s*\(/u.test(content))
            foundNonApiSites.add(`${surface}|${file}|changes.stream`);
        }
      }
    }
  }

  expect(
    [...foundApiSites].filter((s) => !claimedApiSites.has(s)).sort(),
    "unclaimed api.<group>.<op> call sites",
  ).toEqual([]);
  expect(
    [...claimedApiSites].filter((s) => !foundApiSites.has(s)).sort(),
    "stale api.<group>.<op> claims",
  ).toEqual([]);
  expect(
    [...foundNonApiSites].filter((s) => !claimedNonApiSites.has(s)).sort(),
    "unclaimed SSE / provisioning / lifecycle call sites",
  ).toEqual([]);
  expect(
    [...claimedNonApiSites].filter((s) => !foundNonApiSites.has(s)).sort(),
    "stale SSE / provisioning / lifecycle claims",
  ).toEqual([]);
});

it("pins gap and exclusion counts per surface so gaps can only go down", () => {
  const gaps = rows.filter((r) => r.status === "gap");
  const excluded = rows.filter((r) => r.status === "excluded");
  expect(countsBySurface(gaps), `gaps by owner: ${ownedCounts(gaps)}`).toEqual(
    pinnedGapsBySurface,
  );
  expect(
    countsBySurface(excluded),
    `excluded by owner: ${ownedCounts(excluded)}`,
  ).toEqual(pinnedExcludedBySurface);
});
