# 0025. Auth is carried from candidate 15; client-core holds the credential; tests are isolated

Status: accepted, 2026-11-21 (owner batch 2, Q5 and Q6)

## Context

Candidate 15's auth model works (its ADR-0005). Test runs that touched the owner's Keychain were voided by notifications from other programs.

## Decision

- One owner passphrase; 7-day Sessions with no sliding renewal; named Access Tokens, optionally scoped to a Profile, read-only or read-write, revocable; sign-in lockout after 10 wrong passphrases for an hour; `reset-passphrase` after the macOS account password.
- client-core holds the credential and its epoch. Electron stores it with `safeStorage` in normal use.
- Electron test runs use a scratch home and an in-memory credential store, with a log watch; a Keychain notification voids the run. A separate macOS test account is set up before M4-8. Nothing touches the system pasteboard.

## Rejected

- New auth design: not needed for parity.

## Consequences

Every Electron driver run in the harness starts in the scratch-home test mode.
