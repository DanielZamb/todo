# 0015. Candidate 15's domain rules are carried as written

Status: accepted, 2026-11-21 (owner batch 1, Q1: parity)

## Context

Parity means keeping candidate 15's proven behaviour. Its ADRs are copied unchanged into `docs/adr/c15/` for reference.

## Decision

- These candidate 15 records bind the rewrite as written, with the amendments listed:
  - 0005 single owner, Profiles, two credential kinds (see ADR-0025);
  - 0006 time model and RFC 5545 recurrence;
  - 0007 operation log (see ADR-0004, ADR-0019);
  - 0008 Purge redacts History content;
  - 0010 Profile deletion;
  - 0011 and 0013 Attachments;
  - 0012 owner Snapshots (copies go under the new home);
  - 0014 and 0015 Task search (amended by ADR-0022: the matcher runs in client-core);
  - 0016 Dependencies form a DAG (its "parent Tasks" advice wording follows the hierarchy ruling below);
  - 0017 Pele renders Task graphs;
  - 0018 Dependencies are replayable History;
  - 0019 authorized read-only discovery;
  - 0020 Diagnostics (carried into ADR-0009).
- Superseded: 0001 by ADR-0001, 0002 by ADR-0002, 0003 by ADR-0003, 0004 (already superseded), 0009 by ADR-0005, 0023 by ADR-0017.
- Owner ruling, 2026-11-21: there is no parent or subtask concept. A Task that stands for a larger piece of work depends on its parts. No hierarchy table, field or view exists.

## Rejected

- Redesigning domain rules during the rewrite: parity first, changes after cutover through new ADRs.

## Consequences

Where a carried record and a rewrite ADR disagree, the rewrite ADR wins.
