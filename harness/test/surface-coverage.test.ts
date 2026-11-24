import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import {
  allowedRawServerRoutes,
  extractApiOpFromSnippet,
  extractContractOps,
  extractOpenApiOps,
  flat,
  type InternalRow,
  inspectServerWiring,
  internalHeader,
  isSource,
  literal,
  type MatrixRow,
  matrixHeader,
  matrixKey,
  parseTsv,
  readRepoText,
  repoRoot,
  type Surface,
  surfaceDirs,
  surfaces,
} from "../src/surface-coverage-contract.ts";
import {
  collectClaimedSites,
  countsBySurface,
  findEnclosingStubContext,
  listCliCommandNames,
  ownedCounts,
  reachableFiles,
  scanClientSurfaces,
} from "../src/surface-coverage-scan.ts";

// P1 6994253f. Server-to-Surface Coverage Matrix: every declared contract operation (HttpApiEndpoint in TodoApi +
// ProvisioningRequest in provisioning.ts) is audited across client-core, CLI, and Electron, and every server handler,
// raw server route, and client HTTP/SSE/socket caller is checked in both directions.
// Reads text only via harness/src/surface-coverage-{contract,scan}.ts and imports no app code (ADR-0010).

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

const gapOwnerShape = /^(?:M\d-\d|[0-9a-f]{8})$/u;
const excludedOwnerShape = /^decision:[A-Za-z0-9-]+$/u;

const rows: MatrixRow[] = parseTsv(
  "harness/fixtures/surface-coverage/matrix.tsv",
  matrixHeader,
);
const internals: InternalRow[] = parseTsv(
  "harness/fixtures/surface-coverage/internal-callers.tsv",
  internalHeader,
);

it("lists every contract HTTP and provisioning operation across all three surfaces, matching OpenAPI", () => {
  const {
    ops,
    groupOrder,
    definedGroups,
    totalDeclaredGroups,
    totalDeclaredEndpoints,
    orphanHttpFiles,
    extraSocketFiles,
  } = extractContractOps();
  expect(
    [...definedGroups].sort(),
    "every HttpApiGroup in packages/contract/src/http/ must be registered on TodoApi",
  ).toEqual([...groupOrder].sort());
  expect(
    totalDeclaredGroups,
    "orphan HttpApiGroup.make outside registered TodoApi groups",
  ).toBe(groupOrder.length);
  const httpCount = ops.filter((op) => op.transport === "http").length;
  expect(httpCount, "orphan HttpApiEndpoint in packages/contract/src").toBe(
    totalDeclaredEndpoints,
  );
  expect(orphanHttpFiles).toEqual([]);
  expect(extraSocketFiles).toEqual([]);

  const parsedHttp = [
    ...new Set(
      ops
        .filter((op) => op.transport === "http")
        .map((op) => `${op.operation_id} ${op.method} ${op.path}`),
    ),
  ].sort();
  expect(parsedHttp).toEqual(extractOpenApiOps());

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
  const wiring = inspectServerWiring(ops);
  expect(wiring.missingHttpHandlers, "missing HTTP server handlers").toEqual(
    [],
  );
  expect(
    wiring.missingProvisioningHandlers,
    "missing provisioning server handlers",
  ).toEqual([]);
  expect(wiring.nonLiteralRawRoutes, "non-literal HttpRouter.add").toEqual([]);
  expect(wiring.rawRoutes).toEqual([...allowedRawServerRoutes].sort());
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
  const cliCommands = listCliCommandNames();

  for (const row of rows.filter((r) => r.status === "covered")) {
    const label = matrixKey(row);
    const surface = row.surface as Surface;
    for (const field of [row.source, row.entry_source]) {
      expect(isSource(field), `${label} source ${field}`).toBe(true);
      expect(
        surfaceDirs[surface].some((prefix) => field.startsWith(prefix)),
        `${label} ${field} belongs to ${surface}`,
      ).toBe(true);
      expect(
        existsSync(join(repoRoot, field)),
        `${label} exists ${field}`,
      ).toBe(true);
    }

    const srcFlat = flat(readRepoText(row.source));
    const entryFlat = flat(readRepoText(row.entry_source));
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
    expect(existsSync(join(repoRoot, row.source)), label).toBe(true);
    expect(flat(readRepoText(row.source)), label).toContain(flat(row.snippet));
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
  const { claimedApiSites, claimedNonApiSites } = collectClaimedSites(
    rows,
    internals,
  );
  const {
    foundApiSites,
    foundNonApiSites,
    undeclaredApiCalls,
    transportViolations,
  } = scanClientSurfaces(validHttpOps);

  expect(undeclaredApiCalls, "undeclared api calls").toEqual([]);
  expect(transportViolations, "unexpected raw transport callers").toEqual([]);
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
