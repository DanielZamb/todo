# 0024. Styling is Tailwind v4 with the prototype's tokens

Status: accepted, 2026-11-21 (owner batch 2, Q2)

## Context

Candidate 15's Electron UI had one 5,514-line stylesheet.

## Decision

- Tailwind v4, with the TOKENS.md values as CSS variables.
- Styles sit beside each component; there is no global shell stylesheet.
- The global stylesheet starts with `@layer ui-sdk; @import "tailwindcss"; @import "@ui-sdk/core/web.css" layer(components);` so Tailwind's base does not reset ui-sdk.

## Rejected

- Plain CSS modules with tokens: workable, but the prototype's design is expressed in Tailwind.

## Consequences

A CSS change is checked against every selector the harness relies on.
