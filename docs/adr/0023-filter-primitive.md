# 0023. Filter is a primitive with one grammar

Status: accepted, 2026-11-21 (owner directive; docs/research/search-filter.md)

## Context

Each candidate 15 client parsed filters its own way; candidate 16's typed words were a prototype without a parser.

## Decision

- `packages/domain/task-query/filter/{ast,parse,format,evaluate}.ts`: one AST of tagged predicates (Project and Tag by name or id, Status, Priority, Energy, Due, Scheduled, Estimate, Ready, Blocked, Attachment, id prefix), parsed once at the boundary, evaluated against one Read cut and planning clock.
- Typed words follow candidate 16 (`p1`, `e>=3`, `@launch`, `#ops`, `due:fri`, `s:open`, `est<30`, `ready`) with the additions in the research report. In the search box a recognised typed word becomes a Chip on Enter; in the CLI, `--filter '<words>'` takes the same grammar, and unknown words are usage errors.
- Every legacy CLI flag maps onto the AST with its exact candidate 15 meaning, including the two meanings of Today (List: due or scheduled that day, closed included; Catalog: open only, with Overdue), held as distinct predicates and stages.

## Rejected

- Copying candidate 16's label-prefix lookup as the parser: it is a suggestion UI, kept as such.

## Consequences

Chip labels, suggestions and display order are renderer concerns.
