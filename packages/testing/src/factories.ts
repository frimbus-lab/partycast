import { fc } from '@fast-check/vitest';

import { SchemaCompiler } from './arbitraries';
import type { Overrides, Protocol, WireProtocol } from './protocol';
import { components, isSchema, type SchemaName } from './schema';
import { nextSeed } from './seed';

type Models = Readonly<Record<SchemaName, unknown>>;

/** Factories for every component schema; `M` maps each schema name to its value type. */
export interface Factories<M extends Models> {
  /** Every value of schema `name` as a fast-check arbitrary, with `overrides` applied. */
  arbitrary<N extends SchemaName>(name: N, overrides?: Overrides<M[N]>): fc.Arbitrary<M[N]>;
  /** One value of schema `name`, with `overrides` applied. */
  build<N extends SchemaName>(name: N, overrides?: Overrides<M[N]>): M[N];
  /**
   * `count` values of schema `name`, each with `overrides` applied. Values with an `id`
   * have distinct ones, as in any list a server sends, unless `overrides` sets the id.
   */
  buildList<N extends SchemaName>(name: N, count: number, overrides?: Overrides<M[N]>): M[N][];
}

function factories<M extends Models>(strict: boolean): Factories<M> {
  const compiler = new SchemaCompiler(components, strict);
  const arbitrary = <N extends SchemaName>(name: N, overrides?: Overrides<M[N]>) => {
    const values = compiler.component(name) as fc.Arbitrary<M[N]>;
    const changes = overrideEntries(name, overrides);
    return changes.length === 0 ? values : values.map((value) => applyOverrides(value, changes));
  };
  const buildList = <N extends SchemaName>(name: N, count: number, overrides?: Overrides<M[N]>) => {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError(`count must be a non-negative integer, not ${count}`);
    }
    const values = arbitrary(name, overrides);
    if (count < 2 || !generatesId(name, overrides)) {
      return fc.sample(values, { numRuns: count, seed: nextSeed() });
    }
    // fast-check favours small numbers, so 20 members drawn one by one repeat an id in one
    // list out of four: a test would meet two members with one id by chance.
    const list = fc.uniqueArray(values, { minLength: count, maxLength: count, selector: idOf });
    return fc.sample(list, { numRuns: 1, seed: nextSeed() })[0] as M[N][];
  };
  const build = <N extends SchemaName>(name: N, overrides?: Overrides<M[N]>) =>
    buildList(name, 1, overrides)[0] as M[N];
  return { arbitrary, build, buildList };
}

const idOf = (value: unknown): unknown => (value as { readonly id: unknown }).id;

/** Whether values of schema `name` get a generated `id`: it has one, not overridden. */
function generatesId(name: SchemaName, overrides: unknown): boolean {
  const properties = components[name]?.properties;
  const overridden = isSchema(overrides) && Object.hasOwn(overrides, 'id');
  return isSchema(properties) && Object.hasOwn(properties, 'id') && !overridden;
}

/** Checks that every overridden field exists, which catches misspelt and removed fields. */
function overrideEntries(name: SchemaName, overrides: unknown): [string, unknown][] {
  const entries = isSchema(overrides) ? Object.entries(overrides) : [];
  // Stryker disable next-line OptionalChaining: unreachable, the compiler has already found `name`
  const properties = components[name]?.properties;
  for (const [key] of entries) {
    if (!isSchema(properties) || !Object.hasOwn(properties, key)) {
      throw new TypeError(`Schema ${name} has no property "${key}"`);
    }
  }
  return entries;
}

/** Sets each overridden field, removing those overridden with `undefined`. */
function applyOverrides<T>(value: T, changes: [string, unknown][]): T {
  const result: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const [key, change] of changes) {
    if (change === undefined) {
      delete result[key];
    } else {
      result[key] = change;
    }
  }
  return result as T;
}

/**
 * Strict factories, the default: values have exactly the generated TypeScript types of
 * @partycast/protocol, so open enums take only known values and optional fields are
 * absent rather than `null`.
 */
export const { arbitrary, build, buildList } = factories<Protocol>(true);

/**
 * Wire factories, for decoder and tolerance tests: values cover everything the OpenAPI
 * document allows, including enum values a newer server may add and `null` optionals.
 */
export const wire: Factories<WireProtocol> = factories<WireProtocol>(false);
