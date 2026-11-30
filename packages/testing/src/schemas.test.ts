import { test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { arbitrary, buildList, type SchemaName, schemaNames, wire } from './index';
import { components, isSchema } from './schema';
import { errorsText, validator } from './test-support/validator';

/** Optional properties of an object schema, or none for other schemas. */
function optionalKeys(name: SchemaName): string[] {
  const { properties, required = [] } = components[name] ?? {};
  const keys = isSchema(properties) ? Object.keys(properties) : [];
  return keys.filter((key) => !(required as string[]).includes(key));
}

const containsNull = (value: unknown): boolean =>
  value === null ||
  (typeof value === 'object' && Object.values(value as object).some(containsNull));

describe('every component schema', () => {
  for (const name of schemaNames) {
    test.prop([wire.arbitrary(name)])(`${name}: wire values match the document`, (value) => {
      const validate = validator('wire', name);
      expect(validate(value), errorsText(validate)).toBe(true);
    });

    test.prop([arbitrary(name)])(
      `${name}: strict values match the strict document and the wire one`,
      (value) => {
        for (const mode of ['strict', 'wire'] as const) {
          const validate = validator(mode, name);
          expect(validate(value), `${mode}: ${errorsText(validate)}`).toBe(true);
        }
        expect(containsNull(value)).toBe(false);
      },
    );
  }

  it.each(schemaNames.filter((name) => optionalKeys(name).length > 0))(
    '%s sometimes leaves out each optional field, in both modes',
    (name) => {
      for (const values of [buildList(name, 200), wire.buildList(name, 200)] as object[][]) {
        for (const key of optionalKeys(name)) {
          expect(
            values.some((value) => key in value),
            `${key} present`,
          ).toBe(true);
          expect(
            values.some((value) => !(key in value)),
            `${key} absent`,
          ).toBe(true);
        }
      }
    },
  );

  it('are checked by validators that reject values outside them', () => {
    const [member] = buildList('Member', 1);
    const { id: _, ...withoutId } = member ?? { id: 0 };
    for (const bad of [
      withoutId,
      { ...member, role: 7 },
      { ...member, id: -1 },
      { ...member, id: 2 ** 53 },
    ]) {
      expect(validator('wire', 'Member')(bad)).toBe(false);
    }
    expect(validator('wire', 'ProtocolRange')({ min: 2 ** 31, max: 0 })).toBe(false);
    expect(validator('wire', 'ProtocolRange')({ min: 2 ** 31 - 1, max: 0 })).toBe(true);
    expect(validator('strict', 'Member')({ ...member, role: 'streamer' })).toBe(false);
    expect(validator('wire', 'Member')({ ...member, role: 'streamer' })).toBe(true);
    expect(validator('strict', 'Message')({ ...buildList('Message', 1)[0], authorId: null })).toBe(
      false,
    );
  });
});

describe('open enums and nullable fields', () => {
  const known = new Set<string>(['owner', 'admin', 'moderator', 'member', 'newMember']);

  it('take only known values in strict mode', () => {
    expect(buildList('Role', 300).every((role) => known.has(role))).toBe(true);
  });

  it('also take values a newer server may add, and null, in wire mode', () => {
    const roles: string[] = wire.buildList('Role', 400);
    expect(roles.filter((role) => known.has(role)).length).toBeGreaterThan(200);
    expect(roles.some((role) => !known.has(role))).toBe(true);
    expect(wire.buildList('Message', 200).some((message) => message.authorId === null)).toBe(true);
  });
});
