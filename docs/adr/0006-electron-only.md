# 0006. Electron is the only desktop client; SwiftUI is removed

Status: accepted, 2026-11-21 (owner)

## Context

Every capability had to be built twice (Electron and SwiftUI). The Swift side needed a regenerated client, offscreen renders, Keychain-free runs, an Opus UI seat and hands-on passes, and a shared build slot serialized everything.

## Decision

- The Mac SwiftUI client is not carried. Mac-only behaviours of candidate 15 are listed once and ruled on by the owner one by one; each kept one becomes an Electron capability.
- A React Native mobile client comes after cutover, on client-core (ADR-0026).

## Rejected

- Keeping SwiftUI as a thin shell: still a second UI per capability.

## Consequences

No Swift toolchain, slot or Mac gates in this repo.
