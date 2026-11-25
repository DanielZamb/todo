// M7-6 SURFACES mechanical structure rules (ADR-0001, ADR-0013, ADR-0017, ADR-0025).
//
// Enforces four zero-false-positive SURFACES architecture invariants without line-count
// limits (which ADR-0013 explicitly rejects):
//   1. `clientCoreHeadlessRule` (ADR-0001 / ADR-0017): keeps `packages/client-core/src/`
//      free of UI/desktop/Node runtime dependencies (`react`, `react-dom`, `electron`,
//      `@ui-sdk/*`, `node:*`) and bare DOM globals (`window.`, `document.`, `localStorage`,
//      `sessionStorage`).
//   2. `rendererSandboxBoundaryRule` (ADR-0017 / ADR-0025): keeps non-test renderer source
//      under `apps/electron/src/` isolated from Electron/Node/Bun/Store/Sync APIs, allowing
//      non-type-only relative desktop imports only for renderer-safe `desktop/bridge.ts` and
//      `desktop/http-host.ts`.
//   3. `cliClientCoreRule` (ADR-0017): keeps non-test `apps/cli/src/` routed through
//      `@todo/client-core` without Electron/UI/store/sync/SQLite imports.
//   4. `surfacesAcyclicRule` (ADR-0013): enforces zero runtime (non-type-only) relative
//      import cycles across SURFACES source (`packages/client-core/src/`, `apps/cli/src/`,
//      `apps/electron/src/`, and `apps/electron/desktop/`).
//
// Text-only module: never touches the filesystem; `scripts/check-structure.ts` and
// `apps/cli/test/surfaces-structure-rule.test.ts` feed it `{ path, text }`.

export type TrackedText = { readonly path: string; readonly text: string };

export const clientCoreHeadlessRule = {
  id: "ADR-0001 / ADR-0017",
  text: "packages/client-core/src stays headless without UI, desktop, Node, or bare DOM globals",
} as const;

export const rendererSandboxBoundaryRule = {
  id: "ADR-0017 / ADR-0025",
  text: "apps/electron/src imports only client-core, contract, UI, and renderer-safe desktop bridges",
} as const;

export const cliClientCoreRule = {
  id: "ADR-0017",
  text: "apps/cli/src stays free of electron, UI frameworks, store, sync, and bun:sqlite",
} as const;

export const surfacesAcyclicRule = {
  id: "ADR-0013",
  text: "SURFACES runtime module graphs contain zero relative value import cycles",
} as const;

const codeExtension = /\.(?:ts|tsx|mts|cts|js|mjs)$/u;
const testFile = /\.test\./u;

const clientCoreFile =
  /^packages\/client-core\/src\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/u;
const rendererSourceFile =
  /^apps\/electron\/src\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/u;
const cliSourceFile = /^apps\/cli\/src\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/u;
const surfacesCodeFile =
  /^(?:packages\/client-core\/src|apps\/cli\/src|apps\/electron\/src|apps\/electron\/desktop)\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/u;

const clientCoreForbiddenImport =
  /^(?:react(?:\/|$)|react-dom(?:\/|$)|electron(?:\/|$)|@ui-sdk\/|node:)/u;
const rendererForbiddenImport =
  /^(?:electron(?:\/|$)|node:|bun:|bun$|@todo\/store(?:\/|$)|@todo\/sync(?:\/|$)|bun:sqlite$)/u;
const cliForbiddenImport =
  /^(?:electron(?:\/|$)|react(?:\/|$)|react-dom(?:\/|$)|@ui-sdk\/|@todo\/store(?:\/|$)|@todo\/sync(?:\/|$)|bun:sqlite$)/u;

const rendererAllowedDesktopModules = new Set([
  "apps/electron/desktop/bridge.ts",
  "apps/electron/desktop/http-host.ts",
]);

const clientCoreDomChecks: ReadonlyArray<{
  readonly label: string;
  readonly pattern: RegExp;
}> = [
  { label: "window global", pattern: /(?<![.\w$])window\s*\./u },
  { label: "document global", pattern: /(?<![.\w$])document\s*\./u },
  { label: "localStorage global", pattern: /(?<![.\w$])localStorage\b/u },
  { label: "sessionStorage global", pattern: /(?<![.\w$])sessionStorage\b/u },
];

type ParsedImport = {
  readonly specifier: string;
  readonly typeOnly: boolean;
};

const staticFromImport =
  /(?:^|[;\n])\s*(?:import|export)\s+([\s\S]*?)\s+from\s*["']([^"']+)["']/gu;
const sideEffectImport = /(?:^|[;\n])\s*import\s+["']([^"']+)["']/gu;
const dynamicImportOrRequire =
  /\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/gu;

/** Strips `//` and `/* ... *\/` comments outside string/template literals while preserving line numbers. */
function stripComments(text: string): string {
  const out: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    const next = text[i + 1] ?? "";

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out.push("\n");
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      } else if (ch === "\n") {
        out.push("\n");
      }
      continue;
    }
    if (inSingle || inDouble || inTemplate) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (inSingle && ch === "'") {
        inSingle = false;
      } else if (inDouble && ch === '"') {
        inDouble = false;
      } else if (inTemplate && ch === "`") {
        inTemplate = false;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "`") inTemplate = true;
    out.push(ch);
  }
  return out.join("");
}

function isTypeOnlyClause(rawClause: string): boolean {
  const clause = rawClause.trim();
  if (/^type(?:\s+\{|\s+\*|\s+[A-Za-z_$])/u.test(clause)) return true;
  if (clause.startsWith("{") && clause.endsWith("}")) {
    const specifiers = clause
      .slice(1, -1)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    return specifiers.every((item) => /^type\s+/u.test(item));
  }
  return false;
}

function parseImports(text: string): ParsedImport[] {
  const stripped = stripComments(text);
  const found: ParsedImport[] = [];
  for (const match of stripped.matchAll(staticFromImport)) {
    const clause = match[1];
    const specifier = match[2];
    if (clause !== undefined && specifier) {
      found.push({ specifier, typeOnly: isTypeOnlyClause(clause) });
    }
  }
  for (const match of stripped.matchAll(sideEffectImport)) {
    const specifier = match[1];
    if (specifier) found.push({ specifier, typeOnly: false });
  }
  for (const match of stripped.matchAll(dynamicImportOrRequire)) {
    const specifier = match[1];
    if (specifier) found.push({ specifier, typeOnly: false });
  }
  return found;
}

function resolveRelativePath(fromPath: string, specifier: string): string {
  const parts = fromPath.split("/").slice(0, -1);
  for (const segment of specifier.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/");
}

function resolveKnownFile(
  known: ReadonlySet<string>,
  fromPath: string,
  specifier: string,
): string | undefined {
  const base = resolveRelativePath(fromPath, specifier);
  if (known.has(base)) return base;
  for (const suffix of [
    ".ts",
    ".tsx",
    ".mts",
    ".cts",
    ".js",
    ".mjs",
    "/index.ts",
    "/index.tsx",
    "/index.js",
  ]) {
    const candidate = `${base}${suffix}`;
    if (known.has(candidate)) return candidate;
  }
  return undefined;
}

export function clientCoreHeadlessViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!clientCoreFile.test(path) || testFile.test(path)) continue;
    for (const { specifier } of parseImports(text)) {
      if (clientCoreForbiddenImport.test(specifier)) {
        found.push(`${path} imports ${specifier}`);
      }
    }
    const lines = stripComments(text).split("\n");
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index] ?? "";
      for (const { label, pattern } of clientCoreDomChecks) {
        if (pattern.test(line)) {
          found.push(`${path}:${index + 1} uses ${label}`);
        }
      }
    }
  }
  return found;
}

export function rendererSandboxBoundaryViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!rendererSourceFile.test(path) || testFile.test(path)) continue;
    for (const { specifier, typeOnly } of parseImports(text)) {
      if (rendererForbiddenImport.test(specifier)) {
        found.push(`${path} imports ${specifier}`);
        continue;
      }
      if (!typeOnly && specifier.startsWith(".")) {
        const resolved = resolveRelativePath(path, specifier);
        if (
          resolved.startsWith("apps/electron/desktop/") &&
          !rendererAllowedDesktopModules.has(resolved)
        ) {
          found.push(`${path} imports host desktop module ${specifier}`);
        }
      }
    }
  }
  return found;
}

export function cliClientCoreViolations(
  files: readonly TrackedText[],
): string[] {
  const found: string[] = [];
  for (const { path, text } of files) {
    if (!cliSourceFile.test(path) || testFile.test(path)) continue;
    for (const { specifier } of parseImports(text)) {
      if (cliForbiddenImport.test(specifier)) {
        found.push(`${path} imports ${specifier}`);
      }
    }
  }
  return found;
}

export function surfacesAcyclicViolations(
  files: readonly TrackedText[],
): string[] {
  const sources = files
    .filter(
      ({ path }) =>
        surfacesCodeFile.test(path) &&
        codeExtension.test(path) &&
        !testFile.test(path),
    )
    .sort((left, right) => left.path.localeCompare(right.path));
  const known = new Set(sources.map(({ path }) => path));
  const edges = new Map<string, readonly string[]>();

  for (const { path, text } of sources) {
    const targets = new Set<string>();
    for (const { specifier, typeOnly } of parseImports(text)) {
      if (typeOnly || !specifier.startsWith(".")) continue;
      const target = resolveKnownFile(known, path, specifier);
      if (target) targets.add(target);
    }
    edges.set(path, [...targets].sort());
  }

  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const seenCycles = new Set<string>();
  const cycles: string[] = [];

  const visit = (node: string) => {
    state.set(node, "visiting");
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      const nextState = state.get(next);
      if (nextState === "visiting") {
        const cycleNodes = stack.slice(stack.indexOf(next));
        let minIndex = 0;
        for (let i = 1; i < cycleNodes.length; i++) {
          if ((cycleNodes[i] ?? "") < (cycleNodes[minIndex] ?? "")) {
            minIndex = i;
          }
        }
        const canonicalNodes = [
          ...cycleNodes.slice(minIndex),
          ...cycleNodes.slice(0, minIndex),
        ];
        const key = canonicalNodes.join(" -> ");
        if (!seenCycles.has(key)) {
          seenCycles.add(key);
          cycles.push(`${key} -> ${canonicalNodes[0]}`);
        }
      } else if (!nextState) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, "done");
  };

  for (const { path } of sources) {
    if (!state.has(path)) visit(path);
  }
  return cycles;
}
