# 0012. The renderer builds on ui-sdk with the candidate 16 prototype's design

Status: accepted, 2026-11-21 (owner)

## Context

The candidate 16 prototype (1a4448eb) settled the design on shadcn. The owner swapped the primitives for ui-sdk and kept the design decisions.

## Decision

- `apps/electron` uses `@ui-sdk/react` and `@ui-sdk/core`, always on their latest release (`minimumReleaseAgeExclude` in `pnpm-workspace.yaml`).
- `design/electron/DESIGN.md`, `TOKENS.md` and `STATES.md` of candidate 16 bind. Where they are silent, the prototype is the reference, minus the veto list. Hidden values get a reveal switch. Task ids are shown with a quick copy wherever a Task is.
- Before using ui-sdk, follow `.agents/skills/ui-sdk/SKILL.md` and read `node_modules/@ui-sdk/react/docs/llms.txt`.

## Rejected

- Keeping shadcn: the owner's call.

## Consequences

Accessible names and roles from ui-sdk are what the harness's Electron driver selects on.
