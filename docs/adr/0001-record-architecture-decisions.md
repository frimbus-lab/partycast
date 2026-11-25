# 1. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-11-24

## Context

PartyCast is maintained in the open by people who were not present when
decisions were made. Projects that keep research notes, status reports and
decisions side by side make it hard to tell which ones still bind.

## Decision

Durable decisions live in `docs/adr/NNNN-title.md`. Each has a status
(Proposed, Accepted, Superseded by N), a date, context, the decision and its
consequences. An ADR is never rewritten after acceptance; a later ADR
supersedes it. Research belongs in pull requests and issues, not in `docs/`.

## Consequences

- Reviewers can reject a change that contradicts an accepted ADR, unless the
  same change adds a superseding one.
- `docs/` stays small: architecture, roadmap, ADRs, specifications, and
  later hosting guides. A document belongs there only if it sets a standard
  or states a decision.
