# 0016. Details are drawn from field descriptors in the contract

Status: accepted, 2026-11-21 (owner batch 2, Q3)

## Context

172 Details rows in candidate 15's Electron rework were each wired by hand with a check.

## Decision

- Each field a client shows carries a descriptor in `packages/contract`: label, group, order, value kind, and whether it is hidden behind a reveal switch. Labels, groups and order are decided by DESIGN.md, never taken from column names.
- The renderer draws Details from the descriptors with one component per value kind. Task Details uses it first.

## Rejected

- Server-driven UI beyond Details: not needed for parity.

## Consequences

A new field is one contract annotation plus its value kind's component, if new.
