# Client sync state machine model

The `client-sync` TLA+/TLC model formally verifies the `client-core` Profile sync state machine, ensuring Bootstrap, Patch application, Gap recovery, Reset/Generation switches, Profile scoping, Intent settlement, and persisted snapshot hydration never lose consistency or apply out-of-order updates.

## Sub-features

- `sync-bootstrap-chain` enforces Bootstrap-before-Patch ordering and strict `patch.predecessor === snapshot.cursor` continuity.
- `sync-gap-recovery` models Gap detection (returning `null` on cursor/profile/generation mismatch) triggering clean catch-up from the last accepted Cursor.
- `sync-reset-generation` models `reset` envelopes (`scope_changed` clearing stale Intents and triggering Profile reselection or clean Bootstrap).
- `sync-intents-settlement` verifies Pending Intent confirmation/rejection settlement and `stale_scope` cleanup across reconnects and aborts.
- `sync-initial-snapshot` verifies `initialSnapshot` hydration respects `profile_id === profile` and reconciles cleanly with subsequent live Patches.

## How to get to it (user POV)

- Run `bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model client-sync`.
- Or invoke `bun --no-install formal/client-sync/check.ts --tla-jar "$TLA2TOOLS_JAR" --evidence-dir <evidenceDir>/client-sync` directly.
- Mapped source modules: `packages/client-core/src/profile-sync.ts`, `packages/client-core/src/profile-store.ts`, and `packages/client-core/src/intents.ts`.

## Driving it with verify-formal-surfaces

Preconditions:

- `doctor.ts` passes (`java >= 11`, `tla2tools-1.7.4.jar` SHA-256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`, and `formal/client-sync/check.ts` exists).

- **Run preflight doctor.** Execute `bun --no-install .agents/skills/verify-formal-surfaces/scripts/doctor.ts --tla-jar "$TLA2TOOLS_JAR" --json`. Exit code is `0` with `"ok": true`.
- **Verify client-sync model.** Execute `bun --no-install .agents/skills/verify-formal-surfaces/scripts/verify.ts --tla-jar "$TLA2TOOLS_JAR" --model client-sync --evidence-dir "$PWD/.scratch/evidence/formal-client-sync"`. Exit code is `0`, `client-sync.stdout.log` contains `"status":"pass"`, and `PASS; evidence survived cleanup` prints.
- **Inspect evidence durability.** Confirm `"$PWD/.scratch/evidence/formal-client-sync/client-sync/"` and `summary.json` remain intact after temporary TLC state directories are removed.

## Gotchas

- `formal/client-sync/check.ts` lands onto `line/surfaces` when W1 merges with W4; use `doctor.ts --offline-authoring` before that merge.
- Editing `applyPatch`, `startProfileSync`, or `createIntents` without reviewing the TLA+ state mapping invalidates the model-to-code correspondence required by `ADR-0026`.
- Running TLC with `TMPDIR` inside the git checkout pollutes working trees with `states/` directories; always run via `verify.ts` or set `TMPDIR` inside `$(getconf DARWIN_USER_TEMP_DIR)`.
