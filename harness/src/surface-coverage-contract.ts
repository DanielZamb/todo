import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Shared pure contract, OpenAPI, TSV, and server-wiring inspectors for P1 6994253f.
// Reads text only and imports no app code (ADR-0010).

export const repoRoot = fileURLToPath(
  new URL("../..", import.meta.url),
).replace(/\/$/u, "");

export const surfaces = ["client-core", "cli", "electron"] as const;
export type Surface = (typeof surfaces)[number];

export const surfaceDirs: Record<Surface, readonly string[]> = {
  "client-core": ["packages/client-core/src/"],
  cli: ["apps/cli/src/"],
  electron: ["apps/electron/src/", "apps/electron/desktop/"],
};

export const matrixHeader = [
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

export const internalHeader = [
  "operation_id",
  "surface",
  "kind",
  "source",
  "snippet",
  "note",
] as const;

export type MatrixRow = Record<(typeof matrixHeader)[number], string>;
export type InternalRow = Record<(typeof internalHeader)[number], string>;

export type ContractOp = {
  readonly operation_id: string;
  readonly transport: "http" | "unix-socket";
  readonly method: string;
  readonly path: string;
};

export const allowedRawServerRoutes = ["GET /openapi.json"] as const;

export const readRepoText = (path: string) =>
  readFileSync(join(repoRoot, path), "utf8");
export const flat = (value: string) => value.replace(/\s+/gu, " ").trim();
export const literal = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
export const isSource = (path: string) =>
  /\.(?:ts|tsx)$/u.test(path) && !/(?:^|\/)test\/|\.test\./u.test(path);

export function listSources(dir: string): string[] {
  return readdirSync(join(repoRoot, dir), { recursive: true })
    .map((entry) => `${dir}/${String(entry).replace(/\\/gu, "/")}`)
    .filter(isSource)
    .sort();
}

export function normalizePath(path: string) {
  return path.replace(/:([A-Za-z0-9_]+)/gu, "{$1}");
}

export const matrixKey = (r: Pick<MatrixRow, "operation_id" | "surface">) =>
  `${r.operation_id} @ ${r.surface}`;

export function extractApiOpFromSnippet(snippet: string): string | undefined {
  const m = /\bapi\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\s*\(/u.exec(snippet);
  return m ? `${m[1]}.${m[2]}` : undefined;
}

export function parseTsv<const Columns extends readonly string[]>(
  path: string,
  columns: Columns,
): Record<Columns[number], string>[] {
  const lines = readRepoText(path)
    .split("\n")
    .filter((line) => line !== "");
  const header = lines[0]?.split("\t") ?? [];
  if (
    header.length !== columns.length ||
    header.some((cell, at) => cell !== columns[at])
  ) {
    throw new Error(`${path} header mismatch`);
  }
  return lines.slice(1).map((line, index) => {
    const cells = line.split("\t");
    if (cells.length !== columns.length) {
      throw new Error(
        `${path} line ${index + 2} expected ${columns.length} cells, got ${cells.length}`,
      );
    }
    return Object.fromEntries(
      columns.map((name, at) => [name, cells[at] as string]),
    ) as Record<Columns[number], string>;
  });
}

export function extractContractOps(): {
  readonly ops: ContractOp[];
  readonly groupOrder: string[];
  readonly definedGroups: string[];
  readonly totalDeclaredGroups: number;
  readonly totalDeclaredEndpoints: number;
  readonly orphanHttpFiles: string[];
  readonly extraSocketFiles: string[];
} {
  const apiSource = readRepoText("packages/contract/src/api.ts");
  const addMatch = /\.add\(([^)]+)\)/u.exec(apiSource);
  if (!addMatch) throw new Error("Missing TodoApi.add(...) in api.ts");
  const groupOrder = (addMatch[1] ?? "")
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
    const src = readRepoText(file);
    for (const m of src.matchAll(
      /export const ([A-Za-z0-9_]+)\s*=\s*HttpApiGroup\.make\(/gu,
    )) {
      definedGroups.push(m[1] as string);
    }
  }
  const totalDeclaredGroups = allContractFiles.reduce(
    (sum, file) =>
      sum + [...readRepoText(file).matchAll(/HttpApiGroup\.make\(/gu)].length,
    0,
  );

  const namedEndpoints = new Map<
    string,
    { readonly method: string; readonly name: string; readonly path: string }
  >();
  for (const file of httpFiles) {
    const src = readRepoText(file);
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
    if (!file) throw new Error(`Missing import file for ${sym}`);
    const src = readRepoText(file);
    const declPattern = new RegExp(
      `export const ${sym}\\s*=\\s*HttpApiGroup\\.make\\("([^"]+)"\\)`,
      "u",
    );
    const decl = declPattern.exec(src);
    if (!decl)
      throw new Error(`Missing group declaration for ${sym} in ${file}`);
    const groupName = decl[1] as string;
    const afterDecl = src.slice(decl.index + decl[0].length);
    const nextExport = /\nexport (?:const|class)\b/u.exec(afterDecl);
    const groupBody = nextExport
      ? afterDecl.slice(0, nextExport.index)
      : afterDecl;

    const addCall = /\.add\(([\s\S]*)\)/u.exec(groupBody);
    if (!addCall) throw new Error(`Missing ${sym}.add(...)`);
    const addArgs = addCall[1] ?? "";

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
        file,
        (accountedHttpEndpointCount.get(file) ?? 0) + 1,
      );
    }
  }

  const totalDeclaredEndpoints = allContractFiles.reduce(
    (sum, file) =>
      sum + [...readRepoText(file).matchAll(/HttpApiEndpoint\./gu)].length,
    0,
  );

  const orphanHttpFiles = httpFiles.filter(
    (f) =>
      readRepoText(f).includes("HttpApiEndpoint.") &&
      !accountedHttpEndpointCount.has(f) &&
      !/^(?:packages\/contract\/src\/http\/(?:profiles|catalog)\.ts)$/u.test(f),
  );

  // Extract ProvisioningRequest members in declaration order from packages/contract/src/provisioning.ts
  const provFile = "packages/contract/src/provisioning.ts";
  const provSrc = readRepoText(provFile);
  const provUnion =
    /export const ProvisioningRequest\s*=\s*Schema\.Union\(\[([\s\S]*?)\]\);/u.exec(
      provSrc,
    );
  if (!provUnion) throw new Error("Missing ProvisioningRequest union");
  const provNamed = new Map<string, string>();
  for (const m of provSrc.matchAll(
    /export const ([A-Za-z0-9_]+)\s*=\s*Schema\.Struct\(\{\s*kind:\s*Schema\.Literal\("([^"]+)"\)/gu,
  )) {
    provNamed.set(m[1] as string, m[2] as string);
  }
  const provOps: ContractOp[] = [];
  const unionBody = provUnion[1] ?? "";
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
      /provisioningSocketPath|encodeProvisioningFrame|Socket/u.test(
        readRepoText(f),
      ),
  );

  return {
    ops: [...httpOps, ...provOps],
    groupOrder,
    definedGroups,
    totalDeclaredGroups,
    totalDeclaredEndpoints,
    orphanHttpFiles,
    extraSocketFiles,
  };
}

export function extractOpenApiOps(): string[] {
  const openapi = JSON.parse(
    readRepoText("packages/contract/openapi.json"),
  ) as {
    paths: Record<string, Record<string, { operationId?: string }>>;
  };
  const out = new Set<string>();
  for (const [path, methods] of Object.entries(openapi.paths)) {
    for (const [method, spec] of Object.entries(methods)) {
      if (
        !["get", "post", "put", "patch", "delete", "head", "options"].includes(
          method.toLowerCase(),
        )
      )
        continue;
      out.add(`${spec.operationId ?? ""} ${method.toUpperCase()} ${path}`);
    }
  }
  return [...out].sort();
}

export function inspectServerWiring(ops: readonly ContractOp[]): {
  readonly missingHttpHandlers: string[];
  readonly missingProvisioningHandlers: string[];
  readonly rawRoutes: string[];
  readonly nonLiteralRawRoutes: string[];
} {
  const serverFiles = listSources("apps/server/src");
  const serverAll = serverFiles.map(readRepoText).join("\n");

  const groupBodies = new Map<string, string[]>();
  for (const file of serverFiles) {
    const src = readRepoText(file);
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

  const missingHttpHandlers: string[] = [];
  const missingProvisioningHandlers: string[] = [];
  const listener = readRepoText("apps/server/src/provisioning/listener.ts");
  const runtime = readRepoText("apps/server/src/provisioning/runtime.ts");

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
      if (!hasHandler) missingHttpHandlers.push(op.operation_id);
    } else if (op.path === "endpoint") {
      if (!listener.includes('request.kind === "endpoint"'))
        missingProvisioningHandlers.push(op.operation_id);
    } else if (op.path === "reset-passphrase") {
      if (!runtime.includes('request.kind === "reset-passphrase"'))
        missingProvisioningHandlers.push(op.operation_id);
    } else if (
      op.path !== "init" ||
      !runtime.includes("initializeOwnerAndProfile(")
    ) {
      missingProvisioningHandlers.push(op.operation_id);
    }
  }

  const rawRoutes: string[] = [];
  const nonLiteralRawRoutes: string[] = [];
  for (const file of serverFiles) {
    const content = readRepoText(file);
    for (const m of content.matchAll(/HttpRouter\.add\s*\(/gu)) {
      const after = flat(content.slice(m.index ?? 0, (m.index ?? 0) + 120));
      const lit = /^HttpRouter\.add\(\s*"([^"]+)",\s*"([^"]+)"/u.exec(after);
      if (!lit) nonLiteralRawRoutes.push(`${file}: ${after}`);
      else rawRoutes.push(`${lit[1]} ${lit[2]}`);
    }
  }

  return {
    missingHttpHandlers,
    missingProvisioningHandlers,
    rawRoutes: rawRoutes.sort(),
    nonLiteralRawRoutes,
  };
}
