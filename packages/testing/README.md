# @partycast/testing

Test data for TypeScript tests, generated from the component schemas of
[`docs/spec/openapi.json`](../../docs/spec/openapi.json) (ADR 0009). The server
generates that document from its Rust types, so after
`mise run openapi:generate` the factories follow the new schema. Only the
`Protocol` map in `src/protocol.ts` needs an entry for a new component, and
type-checking fails until it has one. Development only: Biome stops application code from
importing it.

## Use

State only the fields the test is about and let everything else vary:

```ts
import { arbitrary, build, buildList } from '@partycast/testing';
import { test } from '@fast-check/vitest';

const owner = build('Member', { role: 'owner' }); // a Member
const anonymous = build('Message', { authorId: undefined }); // authorId absent
const members = buildList('Member', 3);

test.prop([arbitrary('Member', { role: 'owner' })])('…', (member) => {
  // holds for every owner
});
```

- **Strict factories** (`arbitrary`, `build`, `buildList`) return exactly the
  generated `@partycast/protocol` types: open enums take only known values,
  and optional fields are absent, never `null`.
- **Wire factories** (`wire.arbitrary`, `wire.build`, `wire.buildList`) cover
  everything the OpenAPI document allows. They add enum values a newer server
  may send and `null` for optional fields, typed as `Wire<T>`. Use them to
  test decoders and tolerance of newer servers.
- Prefer `arbitrary` in property tests. `build` and `buildList` draw a fresh
  value on every call, so a test must not depend on fields it did not
  override.
- `buildList` gives the values of one list distinct `id`s, as a server does,
  unless the overrides set the id.
- An override for a property the schema lacks throws `TypeError`. A schema
  construct the factories do not understand throws `UnsupportedSchemaError`:
  teach `src/arbitraries.ts` the construct, with a test, rather than working
  around it.

## Reproducibility

List `@partycast/testing/vitest-setup` in `setupFiles`. Builds in each test
draw from a seed sequence that restarts before every test. A failing test
prints the sequence's base, and `FC_SEED=<seed>` replays both that and
fast-check property runs. Under Stryker the seed is fixed.

The setup file also sets the time zone to UTC, so a test that reads a date
gives the same result on every machine.
