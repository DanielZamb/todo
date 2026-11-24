import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import {
  extractApiOpFromSnippet,
  type InternalRow,
  isSource,
  listSources,
  type MatrixRow,
  readRepoText,
  repoRoot,
  type Surface,
  surfaceDirs,
  surfaces,
} from "./surface-coverage-contract.ts";

// Reachability, disabled-stub context extraction, reverse client scanning, and count helpers for P1 6994253f.
// Reads text only and imports no app code (ADR-0010).

export const allowedFetchFiles = new Set(["packages/client-core/src/http.ts"]);
export const allowedNodeHttpFiles = new Set([
  "apps/electron/desktop/http-send.ts",
]);
export const allowedSocketFiles = new Set([
  "apps/cli/src/unix-exchange.ts",
  "apps/electron/desktop/unix-exchange.ts",
]);
export const allowedHttpPathFiles = new Set([
  "packages/client-core/src/http.ts",
  "packages/client-core/src/patch-feed.ts",
  "packages/client-core/src/operation-read.ts",
]);
export const telemetryClassifierFile =
  "packages/client-core/src/route-operation.ts";

export function reachableFiles(entryFile: string): Set<string> {
  const visited = new Set<string>();
  const queue = [entryFile];
  const specPattern =
    /(?:import|export)\s[^"'`]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/gu;
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (visited.has(file)) continue;
    visited.add(file);
    const content = readRepoText(file);
    const base = dirname(file);
    for (const m of content.matchAll(specPattern)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (!spec?.startsWith(".")) continue;
      let resolved = normalize(join(base, spec)).replace(/\\/gu, "/");
      if (!/\.(?:ts|tsx)$/u.test(resolved)) {
        if (existsSync(join(repoRoot, `${resolved}.ts`)))
          resolved = `${resolved}.ts`;
        else if (existsSync(join(repoRoot, `${resolved}.tsx`)))
          resolved = `${resolved}.tsx`;
      }
      if (
        isSource(resolved) &&
        existsSync(join(repoRoot, resolved)) &&
        !visited.has(resolved)
      ) {
        queue.push(resolved);
      }
    }
  }
  return visited;
}

export function listCliCommandNames(): Set<string> {
  return new Set(
    [
      ...readRepoText("apps/cli/src/command-names.ts").matchAll(
        /^\s+"([^"]+)",$/gmu,
      ),
      ...readRepoText("apps/cli/src/extra-command-names.ts").matchAll(
        /^\s+"([^"]+)",$/gmu,
      ),
    ].map((m) => m[1] as string),
  );
}

export function findEnclosingStubContext(
  contentFlat: string,
  snippetFlat: string,
) {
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

export function collectClaimedSites(
  rows: readonly MatrixRow[],
  internals: readonly InternalRow[],
): {
  readonly claimedApiSites: Set<string>;
  readonly claimedNonApiSites: Set<string>;
} {
  const claimedApiSites = new Set<string>();
  const claimedNonApiSites = new Set<string>();

  for (const row of rows.filter((r) => r.status === "covered")) {
    const op = extractApiOpFromSnippet(row.snippet);
    if (op) claimedApiSites.add(`${row.surface}|${row.source}|${op}`);
    else if (
      row.how !== "proxy" &&
      /(?:kind:\s*["']|local\.|client\.(?:initialize|resetPassphrase|discover|syncProfile|reconnectProfile)|scope\.(?:patches|operation)|\/(?:events|patches))/u.test(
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
  return { claimedApiSites, claimedNonApiSites };
}

export function scanClientSurfaces(validHttpOps: ReadonlySet<string>): {
  readonly foundApiSites: Set<string>;
  readonly foundNonApiSites: Set<string>;
  readonly undeclaredApiCalls: string[];
  readonly transportViolations: string[];
} {
  const foundApiSites = new Set<string>();
  const foundNonApiSites = new Set<string>();
  const undeclaredApiCalls: string[] = [];
  const transportViolations: string[] = [];

  for (const surface of surfaces) {
    for (const dir of surfaceDirs[surface].map((d) => d.replace(/\/$/u, ""))) {
      for (const file of listSources(dir)) {
        const content = readRepoText(file);

        for (const m of content.matchAll(
          /\bapi\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\s*\(/gu,
        )) {
          const opId = `${m[1]}.${m[2]}`;
          if (!validHttpOps.has(opId)) {
            undeclaredApiCalls.push(
              `${file} calls undeclared contract op ${opId}`,
            );
          }
          foundApiSites.add(`${surface}|${file}|${opId}`);
        }

        if (file !== telemetryClassifierFile) {
          if (/\bfetch\s*\(/u.test(content) && !allowedFetchFiles.has(file)) {
            transportViolations.push(`unexpected fetch() in ${file}`);
          }
          if (
            /from\s+["']node:http["']/u.test(content) &&
            !allowedNodeHttpFiles.has(file)
          ) {
            transportViolations.push(`unexpected node:http in ${file}`);
          }
          if (
            /(?:createConnection|net\.connect)\s*\(/u.test(content) &&
            !allowedSocketFiles.has(file)
          ) {
            transportViolations.push(`unexpected socket connection in ${file}`);
          }
          if (
            /["'`]\/(?:profiles\/|auth\/|snapshots(?:\/|["'`])|health["'`]|tasks\/|openapi\.json["'`])/u.test(
              content,
            ) &&
            !allowedHttpPathFiles.has(file)
          ) {
            transportViolations.push(
              `unexpected raw HTTP route path literal in ${file}`,
            );
          }
        } else if (
          /\bfetch\s*\(|from\s+["']node:http["']|createConnection/u.test(
            content,
          )
        ) {
          transportViolations.push(
            `unexpected raw transport in telemetry classifier ${file}`,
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

  return {
    foundApiSites,
    foundNonApiSites,
    undeclaredApiCalls,
    transportViolations,
  };
}

export function countsBySurface(subset: readonly MatrixRow[]) {
  const counts: Record<Surface, number> = {
    "client-core": 0,
    cli: 0,
    electron: 0,
  };
  for (const row of subset) counts[row.surface as Surface]++;
  return counts;
}

export function ownedCounts(subset: readonly MatrixRow[]) {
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
