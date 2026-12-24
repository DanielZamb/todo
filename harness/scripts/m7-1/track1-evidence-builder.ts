import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type Capability,
  type Evidence,
  loadInventory,
  withEvidence,
} from "../../ledger/inventory.ts";
import {
  mergeEvidenceMaps,
  parseEvidenceFragment,
  serializeEvidenceMap,
} from "./merge-evidence.ts";

export type BlockedTrack1Row = {
  readonly scenario: string;
  readonly ruling: string;
  readonly gap: string;
  readonly codeEvidence: string;
};

export const BLOCKED_TRACK1_ROWS: Readonly<Record<string, BlockedTrack1Row>> =
  {};

export function selectTrack1Rows(
  rows: readonly Capability[],
  baseEvidence: Readonly<Record<string, Evidence>>,
): Capability[] {
  return rows
    .filter(
      (row) =>
        baseEvidence[row.id]?.rewrite === undefined &&
        (row.surface === "electron" ||
          (row.surface === "cli" && !row.id.startsWith("cli.server."))) &&
        (row.policy === "approved-difference" || row.policy === "dropped"),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}

const exactScenarioCitations: Readonly<Record<string, string>> = {
  "cli-argv-list-all-hint":
    "docs/units/P2-087733d4.md, P2 087733d4; apps/cli/src/flag-hints.ts; apps/cli/test/list-input.test.ts (`hints on todo list --all and --no-all with exit 2 invalid_args in md, table, and json`, `does not trigger the --all hint across --, value payloads, --help, or non-list commands`); harness/test/m71-track1-rewrite-only.test.ts.",
  "cli-argv-wrong-flag-hints":
    "docs/units/P2-98645661.md, P2 98645661; apps/cli/src/flag-hints.ts; apps/cli/test/help-and-hints.test.ts (`Wrong-flag recovery hints (P2 98645661)`, all 8 wrong-flag guesses refused with exit 2 and zero HOME writes, preserving --help/-h/--help-human-flag, --, and valid owning flags); harness/test/m71-track1-rewrite-only.test.ts.",
  "cli-batch-edit":
    "docs/units/P2-30f7543f.md, P2 30f7543f; apps/cli/test/field-selection.test.ts (`supports todo import and todo batch-edit with --fields and --compact across json, table, and md`), apps/cli/test/bulk-commands.test.ts, apps/cli/test/projection-bulk.test.ts (`pins candidate 15 field order and drops extra keys at every depth of grown BatchEditReport and ImportReport`).",
  "cli-default-database":
    "docs/units/M4-1.md#public-entry-and-m4-8-handoff, ADR-0011; apps/cli/src/program.ts and apps/cli/src/server-input.ts (ADR-0011 default database under synthetic HOME, absolute scratch TODO_DB accepted, relative rejected); apps/cli/test/frame.test.ts (`resolves the database before discovery`), apps/cli/test/server-input.test.ts (`passes a relative or empty database on as typed`); harness/test/m71-track1-rewrite-only.test.ts.",
  "cli-default-server-port":
    "docs/units/M4-1.md#public-entry-and-m4-8-handoff, ADR-0011; apps/cli/src/server-input.ts and packages/client-core/src/managed-server/operations.ts (defaultServerPort = 4311, port 0 valid, out-of-range refused); apps/cli/test/server-input.test.ts; harness/test/m71-track1-rewrite-only.test.ts.",
  "cli-dependency-advice-wording":
    "docs/units/M5-5.md, packages/domain/src/graph/dependency-warnings.ts (exact warning text for Task dependency count N: That's a lot for one Task...); apps/cli/test/task-dependencies.test.ts, apps/cli/test/projection-dependencies.test.ts, apps/cli/test/output-shapes.test.ts, apps/server/test/task-fields-runtime.test.ts; harness/test/m71-track1-rewrite-only.test.ts.",
  "cli-edit-desc":
    "apps/cli/src/edit-description.ts, apps/cli/src/argv.ts; apps/cli/test/edit-append-desc.test.ts (standalone --append-desc single-newline normalization, mutual exclusion with --desc, whitespace refusal, OCC without rebasing, split single-dash vs equals double-dash), apps/cli/test/help-and-hints.test.ts.",
  "cli-error-auth-required":
    "apps/cli/src/auth-recovery.ts; apps/cli/test/auth-recovery.test.ts (`enriches HTTP 401/403 expired sessions`, `enriches untagged HTTP 401 from cliCommandTree list`, missing credential login hint), apps/cli/test/whoami.test.ts (`fails with auth_required without connecting, mutating, minting, or writing HOME`).",
  "cli-error-server-required":
    "docs/units/M4-1.md#public-entry-and-m4-8-handoff; packages/client-core/src/failures.ts (`serverRequired` exit 1); packages/client-core/test/provisioning.test.ts (`keeps the macOS byte limit and its exact server_required diagnostic`), apps/cli/test/packaged/supervisor.ts (103/104 UTF-8 byte boundary); harness/scripts/m7-1/track1-proof.ts.",
  "cli-error-write-outcome-unknown":
    "docs/units/M4-1.md#cli-contract-and-evidence; packages/client-core/src/failures.ts (`unknownWriteOutcome` exit 1 with History guidance) and packages/client-core/src/intents.ts; packages/client-core/test/provisioning.test.ts (`maps transport errors, in-flight aborts, and post-reply aborts on resetPassphrase to write_outcome_unknown`), apps/cli/test/write-transport.test.ts; harness/test/m71-track1-rewrite-only.test.ts.",
  "cli-graph":
    "M7-1 Track 2 differential run + M9 ea65c0cb (754fcb66; whole-Profile DAG, --depth, --critical; macOS clean-clone gate PASS ad483ba1).",
  "cli-import":
    "docs/units/P2-30f7543f.md, P2 30f7543f; M9 a77a0399/e44a0b7d (a7ad999b; scoped --close-missing-project/--close-missing-prefix, --add-dependencies, apply snapshot_id; apps/cli/test/bulk-commands.test.ts, packages/store/test/import-options.test.ts; macOS clean-clone gate PASS ad483ba1).",
  "cli-init":
    "M9 cb47cbfa (7e54f99b; atomic owner+profile transaction: packages/store/test/initialize-atomic.test.ts, apps/server/test/fixtures/authority-provisioning.ts, apps/cli/test/packaged/supervisor.ts) + 0dd227a3 (3c27b24f; second-init login/profile-create guidance; macOS clean-clone gate PASS ad483ba1).",
  "cli-list":
    "docs/units/P2-30f7543f.md, docs/units/P2-087733d4.md; apps/cli/test/field-selection.test.ts (`supports todo list --fields and --compact`), apps/cli/test/list-input.test.ts, apps/cli/test/task-purge.test.ts (ordinary list excludes deleted Tasks).",
  "cli-list-status":
    "docs/units/P2-087733d4.md, P2 087733d4; apps/cli/src/list-input.ts; apps/cli/test/list-input.test.ts (`accepts todo list --status all with zero status predicates and echoes status: 'all' in filters`, `keeps explicit status values working and rejects invalid --status values naming all`).",
  "cli-local-provisioning-transport":
    "docs/units/M4-1.md, docs/units/M6-6-reset.md; packages/client-core/src/local-socket.ts (4-byte big-endian length-prefixed UTF-8 JSON up to 8388608 bytes over mode-0600 database.sock); packages/client-core/test/provisioning.test.ts, apps/cli/test/socket.test.ts, apps/cli/test/reset-passphrase.test.ts, apps/cli/test/packaged/supervisor.ts.",
  "cli-man":
    "docs/units/P2-98645661.md, P2 98645661; apps/cli/src/reference.ts, apps/cli/src/reference-guides.ts; apps/cli/test/help-and-hints.test.ts (`centralizes global flags, routing, credential selection, quick filters, and Profile counts in todo man index`, `declutters per-command manual pages`), apps/cli/test/read-only-home.test.ts.",
  "cli-routing-config-write-mode":
    'docs/units/M4-1.md#cli-contract-and-evidence; apps/cli/src/config.ts (`WriteMode = Schema.Literals(["automatic", "direct", "server"])`, invalid exits 2 preserving prior mode), apps/cli/test/packaged/supervisor.ts; harness/test/m71-track1-rewrite-only.test.ts; harness/scripts/m7-1/track1-proof.ts.',
  "cli-schema":
    "decision:L3-2026-11-25-surfaces-e1e1341a-help-and-schema, decisions.md#one Task Version on the wire; apps/cli/src/reference.ts (JSON Schema 2020-12 discovery document $schema https://json-schema.org/draft/2020-12/schema), apps/cli/src/program.ts (todo schema <command> | todo schema --list); apps/cli/test/schema-golden.test.ts (92/92 tests pinning todo schema --list, command output schemas, error schema, and input schemas), apps/cli/test/frame.test.ts, apps/cli/test/read-only-home.test.ts; harness/test/m71-track1-rewrite-only.test.ts.",
  "cli-show":
    "docs/units/P2-461b5b5b.md, docs/units/P2-30f7543f.md; apps/cli/test/task-show-prefix.test.ts (full UUID 1 RPC, unique short hex prefix via cut, ambiguous exit 2, hidden deleted Tasks, profileNotFound preservation), apps/cli/test/field-selection.test.ts (`supports todo show --fields and --compact`).",
  "cli-todo":
    "docs/units/P2-98645661.md, P2 98645661; apps/cli/src/reference.ts; apps/cli/test/help-and-hints.test.ts (`keeps read-only-home --help prefix invariants while showing globals once on root todo and putting command flags and examples first on subcommands`), apps/cli/test/read-only-home.test.ts, apps/cli/test/frame.test.ts.",
  "cli-whoami":
    "docs/units/P2-b88b70e6.md, docs/units/P2-4a65ad41.md; apps/cli/test/whoami.test.ts (JSON generated_at/owner/profile/expires_at parity, Markdown/table deterministic remaining lifetime & 24h todo login renewal notice), apps/cli/test/auth-recovery.test.ts.",
  "cli-error-server-command-not-run":
    "docs/adr/0017-cli-through-client-core.md, docs/units/M1-1.md; static source audit in harness/test/m71-track1-rewrite-only.test.ts proves server_command_not_run and any /local command route are absent from apps/cli/src, packages/client-core/src, apps/server/src, and packages/contract/src; harness/scripts/m7-1/track1-proof.ts proves HTTP 404 on /local/command.",
  "cli-error-server-command-unsupported":
    "docs/adr/0017-cli-through-client-core.md, docs/units/M4-1.md; static source audit in harness/test/m71-track1-rewrite-only.test.ts proves server_command_unsupported is absent across apps/cli/src and packages/client-core/src and --require-server compatibility routing dispatches through client-core/server; harness/scripts/m7-1/track1-proof.ts.",
  "cli-error-server-unverified":
    "docs/units/M1-1.md, harness/ledger/README.md; static source audit in harness/test/m71-track1-rewrite-only.test.ts proves server_unverified is absent across apps/cli/src and packages/client-core/src while unreachable server fails with server_required exit 1; harness/scripts/m7-1/track1-proof.ts.",
  "electron-native-attachment-open":
    "docs/units/M6-9.md, decision:L3-2026-11-25-surfaces-wave6-esc-batch1; apps/electron/desktop/desktop-shell-paths.ts, apps/electron/desktop/desktop-shell-opener.ts (OBSIDIAN_BUNDLE_ID = md.obsidian); apps/electron/test/desktop-shell-paths.test.ts (eligible URL/file opens, Finder Reveal, unsafe-target refusals before lookup, .md/.MD -> md.obsidian when installed and system fallback when absent, .md links open via openExternal); real-OS Obsidian check tracked in docs/units/M8-5-checklist.md.",
  "electron-native-cursor-persistence":
    "docs/units/M5-9.md, docs/units/M8-5-checklist.md; packages/client-core/src/profile-sync.ts (initialSnapshot cursor persistence across relaunches), apps/electron/desktop/desktop-state.ts, apps/electron/src/session/session-state-persistence.ts; packages/client-core/test/profile-sync-cursor.test.ts, apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/desktop-wave7-glue.test.ts.",
  "electron-native-menu-settings":
    "docs/units/M8-5-checklist.md; apps/electron/desktop/app-menu.ts (Todo > Settings..., CommandOrControl+,), apps/electron/desktop/settings-window.ts, apps/electron/src/shell/settings-window-app.tsx; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/settings-window.test.ts, apps/electron/test/desktop-wave7-glue.test.ts.",
  "electron-native-notification-show":
    "docs/units/P2-6f089683.md, docs/units/M6-9.md (m69-notifications live packaged scenario passed); apps/electron/desktop/bridge.ts (`Due now` reminder body formatting); apps/electron/test/desktop-notifications.test.ts (`delivers ReminderFired once per sequence with Task title, Due now + Profile body`), apps/electron/src/shell/notification-settings.test.tsx, apps/electron/src/session/session-reminders.test.ts.",
  "electron-native-tray":
    "docs/units/M8-5-checklist.md; apps/electron/desktop/tray-composer.ts (macOS Menu Bar Tray icon + standalone Quick Add composer BrowserWindow), apps/electron/src/tasks/tray-composer-app.tsx; apps/electron/test/desktop-native-wave7.test.ts, apps/electron/test/tray-composer.test.ts, apps/electron/test/desktop-wave7-glue.test.ts.",
  "electron-search-debounce":
    "docs/units/M5-2.md, docs/units/M5-9.md; local synced-Profile search executes without a 250ms debounce timer or per-input server round trip and retains/replaces superseded cuts cleanly: apps/electron/src/search/use-search-results.test.tsx, apps/electron/src/search/task-search-cut.test.tsx, apps/electron/test/search-input.test.ts; harness/test/m71-track1-rewrite-only.test.ts.",
  "electron-series-rule-conflict":
    "docs/units/P1-6886134b.md (native Series conflict journey passed on build f0360466); apps/electron/src/tasks/conflict-merge.ts, apps/electron/src/tasks/conflict-merge.test.ts (`finds every overlap at once, in the order of the fields, the rule last`), apps/electron/src/tasks/series-dialog-state.test.ts, apps/electron/src/tasks/conflict-view.test.tsx; harness/test/m71-track1-rewrite-only.test.ts.",
};

const routingCitationDocs =
  "docs/units/M4-1.md#cli-contract-and-evidence, apps/cli/src/argv.ts (sharedFlags.direct / sharedFlags.requireServer, conflicting-pair invalid_args exit 2), apps/cli/src/program.ts (compatibility stderr notice and dispatch through client-core/server), apps/cli/test/frame.test.ts, apps/cli/test/packaged/supervisor.ts, harness/test/m71-track1-rewrite-only.test.ts, and harness/scripts/m7-1/track1-proof.ts.";

const versionUnitDocByDomain: Readonly<Record<string, string>> = {
  attach: "docs/units/M6-1.md",
  detach: "docs/units/M6-1.md",
  "label-attachment": "docs/units/M6-1.md",
  "batch-depend": "docs/units/M5-5.md",
  depend: "docs/units/M5-5.md",
  undepend: "docs/units/M5-5.md",
  graph: "docs/units/M5-5.md",
  import: "docs/units/M6-2.md",
  copy: "docs/units/M6-3-cli.md",
  move: "docs/units/M6-3-cli.md",
  revert: "docs/units/M6-3-cli.md",
  cancel: "docs/units/M4-2.md",
  catalog: "docs/units/M4-2.md",
  done: "docs/units/M4-2.md",
  edit: "docs/units/M4-2.md",
  error: "docs/units/M4-2.md",
  list: "docs/units/M4-2.md",
  reopen: "docs/units/M4-2.md",
  rm: "docs/units/M4-2.md",
  show: "docs/units/M4-2.md",
};

function tryResolveTrack1Citation(row: Capability): string | undefined {
  const exact = exactScenarioCitations[row.scenario];
  if (exact) return exact;

  if (row.scenario === "cli-routing-direct") {
    const command = row.id.replace(/^cli\.flag\./, "").replace(/\.direct$/, "");
    return `--direct compatibility routing for CLI command "${command}": ${routingCitationDocs}`;
  }
  if (row.scenario === "cli-routing-require-server") {
    const command = row.id
      .replace(/^cli\.flag\./, "")
      .replace(/\.require-server$/, "");
    return `--require-server compatibility routing for CLI command "${command}": ${routingCitationDocs}`;
  }

  if (
    row.scenario.startsWith("cli-task-error-version-") ||
    row.scenario.startsWith("cli-task-version-")
  ) {
    const isError = row.scenario.startsWith("cli-task-error-version-");
    const suffix = isError
      ? row.scenario.slice("cli-task-error-version-".length).split("-")[0]
      : row.scenario.slice("cli-task-version-".length);
    const domainDoc =
      versionUnitDocByDomain[suffix ?? ""] ?? "docs/units/M4-2.md";
    const isSchemaOnly = row.candidate.includes("| schema evidence |");
    const proofKindNote = isSchemaOnly
      ? "Published CLI schema describes only live `version` (no `entity_version`/`row_version`): apps/cli/src/output-shapes.ts, apps/cli/src/error-shape.ts, apps/cli/src/transfer-schema.ts, apps/cli/test/frame.test.ts, apps/cli/test/schema-golden.test.ts, apps/cli/test/projection-transfer.test.ts."
      : "Live CLI response and conflict/expected-version paths emit single `version` (no `entity_version`/`row_version`) and honor `--expected-version 2`: apps/cli/src/output-shapes.ts, apps/cli/src/error-shape.ts, apps/cli/test/frame.test.ts, apps/cli/test/projection-error.test.ts, apps/cli/test/projection-task.test.ts, apps/cli/test/packaged/task-cli-wire.ts, harness/test/task-version-witness.test.ts.";
    return `${domainDoc}, ${row.ruling}; verified for ${row.id} (${row.scenario}). ${proofKindNote} Audited cleanly via harness/test/m71-track1-rewrite-only.test.ts and harness/scripts/m7-1/track1-proof.ts.`;
  }

  return undefined;
}

function resolveTrack1Citation(row: Capability): string {
  const citation = tryResolveTrack1Citation(row);
  if (citation !== undefined) return citation;
  throw new Error(
    `No Track 1 citation mapping defined for ${row.id} (scenario=${row.scenario})`,
  );
}

function stripMergedTrack1Entries(
  rows: readonly Capability[],
  baseEvidence: Readonly<Record<string, Evidence>>,
): Record<string, Evidence> {
  const stripped: Record<string, Evidence> = { ...baseEvidence };
  for (const row of rows) {
    if (
      row.surface !== "electron" &&
      (row.surface !== "cli" || row.id.startsWith("cli.server."))
    ) {
      continue;
    }
    if (row.policy !== "approved-difference" && row.policy !== "dropped") {
      continue;
    }
    const entry = baseEvidence[row.id];
    if (entry?.rewrite === undefined) continue;
    if (entry.rewrite.citation !== tryResolveTrack1Citation(row)) continue;
    if (entry.candidate !== undefined) {
      stripped[row.id] = { candidate: entry.candidate };
    } else {
      delete stripped[row.id];
    }
  }
  return stripped;
}

export function buildTrack1Evidence(
  rows: readonly Capability[] = loadInventory(),
  baseEvidence: Readonly<Record<string, Evidence>> = parseEvidenceFragment(
    readFileSync(
      fileURLToPath(new URL("../../ledger/evidence.json", import.meta.url)),
      "utf8",
    ),
    "harness/ledger/evidence.json",
  ),
) {
  const selectionBase = stripMergedTrack1Entries(rows, baseEvidence);
  const track1Rows = selectTrack1Rows(rows, selectionBase);
  const fragment: Record<string, Evidence> = {};
  const blockedIds: string[] = [];

  for (const row of track1Rows) {
    if (BLOCKED_TRACK1_ROWS[row.id] !== undefined) {
      blockedIds.push(row.id);
      continue;
    }
    const existing = baseEvidence[row.id];
    const kind = row.policy === "dropped" ? "absence" : "approved-difference";
    const entry: Evidence = {
      ...(existing?.candidate !== undefined
        ? { candidate: existing.candidate }
        : {}),
      rewrite: {
        scenario: row.scenario,
        citation: resolveTrack1Citation(row),
        kind,
        result: "green",
      },
    };
    withEvidence(row, entry);
    fragment[row.id] = entry;
  }

  if (Object.keys(fragment).length + blockedIds.length !== track1Rows.length) {
    throw new Error(
      "Track 1 accounting mismatch between green and blocked ids",
    );
  }

  const mergeCheck = mergeEvidenceMaps(baseEvidence, [fragment], rows);
  const json = serializeEvidenceMap(fragment);

  return {
    totalTrack1: track1Rows.length,
    verifiedCount: Object.keys(fragment).length,
    blockedIds: blockedIds.sort(),
    fragment,
    json,
    mergedGreenRewriteCount: mergeCheck.greenRewriteCount,
  };
}

if (import.meta.main) {
  const [flag = "--dry-run", ...extra] = process.argv.slice(2);
  if (
    extra.length > 0 ||
    (flag !== "--dry-run" && flag !== "--write" && flag !== "--check")
  ) {
    throw new Error(
      "Usage: track1-evidence-builder.ts [--dry-run | --write | --check]",
    );
  }
  const outPath = fileURLToPath(
    new URL("./track1-evidence.json", import.meta.url),
  );
  const built = buildTrack1Evidence();
  if (flag === "--write") {
    writeFileSync(outPath, built.json, "utf8");
  } else if (flag === "--check") {
    const onDisk = readFileSync(outPath, "utf8");
    if (onDisk !== built.json) {
      throw new Error(
        "harness/scripts/m7-1/track1-evidence.json is out of date; run track1-evidence-builder.ts --write",
      );
    }
  }
  console.log(
    JSON.stringify(
      {
        mode: flag,
        totalTrack1: built.totalTrack1,
        verifiedCount: built.verifiedCount,
        blockedIds: built.blockedIds,
        mergedGreenRewriteCount: built.mergedGreenRewriteCount,
      },
      null,
      2,
    ),
  );
}
