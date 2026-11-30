# 21. Nicknames are unique per server

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

After testing 0.1.0 with a friend, the owner asked that no two members of a
server share a nickname: two people called "granwithlasers" in one community
cannot tell their messages apart, and neither can anyone else. Names that
differ only in letter case, accents or the width of their letters read as
the same name. A test community already has two members with the same
nickname.

## Decision

- Two nicknames **match** when their keys are equal. The key of a nickname
  is computed in this order: trim surrounding white space; normalize to
  NFKC; apply Unicode full case folding; decompose (NFD) and drop the
  combining marks in the generic diacritic blocks (U+0300–U+036F,
  U+1AB0–U+1AFF, U+1DC0–U+1DFF and U+FE20–U+FE2F), the zero-width joiner
  U+200D and the variation selectors U+FE00–U+FE0F; recompose (NFC), trim
  again and collapse runs of white space into one space. So "José",
  "JOSE", " jose " and "ｊｏｓｅ" match, "Straße" matches "STRASSE", and
  neither extra spaces between words nor an invisible joiner or selector
  make a new name.
- Marks of other scripts, such as Devanagari vowel signs, spell different
  names, so they are kept; so is the enclosing mark of emoji keycaps
  (U+20E3). Dropping joiners and selectors can make two different emoji
  sequences match, which is the safer mistake for a name. Letters that are not a base letter with a mark,
  such as "ø" or "ł", stay distinct from "o" and "l". Look-alike letters of
  different scripts (confusables) are not matched.
- The server computes keys with ICU4X, the Unicode Consortium's own Rust
  libraries: `icu_normalizer`, already in the tree through `url`, and
  `icu_casemap`. Both are under the Unicode-3.0 license `deny.toml` allows.
- Joining with an invitation and renaming (`PATCH /me`) are refused with
  `409 nickname_taken` when another member's nickname matches. A join checks
  the invitation first, so nobody without a valid one can learn which
  nicknames are taken; a refused join spends no use. A member may
  change the case or accents of their own nickname.
- Keys are not stored. The server compares a new nickname against every
  member's: a community has at most a few hundred members, and no stored key
  can fall behind a newer Unicode version or a change of this rule.
- Only changes are checked. Members who already share a nickname keep it
  until one of them renames, leaves or is removed; keeping one's nickname is
  not a change.

## Consequences

- Clients show `nickname_taken` where the nickname was typed: the join form
  keeps the person on the form to pick another, and a default nickname that
  a server refuses stays that server's to fix, with a notice.
- A clients' own check (length, invisible characters) is unchanged; only the
  server knows the other members' nicknames, so only it checks uniqueness.
- Clients from 0.1.0 show the new code as an unexpected error, and their
  join form stays open, so the person can still try another name.
