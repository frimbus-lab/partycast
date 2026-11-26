import { fc } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { SchemaCompiler } from './arbitraries';
import type { Schema } from './schema';

const compile = (schema: Schema, components: Record<string, Schema> = {}, strict = false) =>
  new SchemaCompiler(components, strict).compile(schema, '#/test');
const sample = (schema: Schema, components?: Record<string, Schema>) =>
  fc.sample(compile(schema, components), 300);

describe('SchemaCompiler', () => {
  it('respects integer formats and bounds', () => {
    const values = sample({ type: 'integer', format: 'int32', minimum: -5, maximum: 5 });
    expect(
      values.every((n) => Number.isInteger(n) && (n as number) >= -5 && (n as number) <= 5),
    ).toBe(true);
    expect(new Set(values)).toEqual(new Set([-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]));
    const int32 = sample({ type: 'integer', format: 'int32' }) as number[];
    expect(int32.every((n) => n >= -(2 ** 31) && n < 2 ** 31)).toBe(true);
    const int64 = sample({ type: 'integer', minimum: 0 }) as number[];
    expect(int64.every((n) => Number.isSafeInteger(n) && n >= 0)).toBe(true);
  });

  it('generates each type of a type list, including null', () => {
    const values = sample({ type: ['string', 'null'] });
    expect(values).toContain(null);
    expect(values.some((value) => typeof value === 'string')).toBe(true);
    expect(values.every((value) => value === null || typeof value === 'string')).toBe(true);
  });

  it('generates both booleans', () => {
    expect(new Set(sample({ type: ['boolean', 'null'] }))).toEqual(new Set([true, false, null]));
  });

  it('generates arrays of their items', () => {
    const values = sample({ type: 'array', items: { type: 'null' } }) as unknown[][];
    expect(
      values.every((value) => Array.isArray(value) && value.every((item) => item === null)),
    ).toBe(true);
    expect(values.some((value) => value.length > 1)).toBe(true);
  });

  it('keeps required properties and only declared ones', () => {
    const schema = {
      type: 'object',
      required: ['a'],
      properties: { a: { type: 'null' }, b: { type: 'null' } },
    };
    const values = sample(schema) as Record<string, unknown>[];
    expect(
      values.every(
        (value) => 'a' in value && Object.keys(value).every((k) => k === 'a' || k === 'b'),
      ),
    ).toBe(true);
    expect(values.some((value) => 'b' in value)).toBe(true);
    expect(values.some((value) => !('b' in value))).toBe(true);
    expect(sample({ type: 'object', title: 'Empty' })).toContainEqual({});
  });

  it('respects string patterns and lengths in code points', () => {
    const values = sample({ type: 'string', pattern: '^[a-c]*$', minLength: 2, maxLength: 3 });
    expect(values.every((value) => /^[a-c]{2,3}$/u.test(value as string))).toBe(true);
    expect(new Set(values.map((value) => (value as string).length))).toEqual(new Set([2, 3]));
    const emoji = sample({ type: 'string', pattern: '^[\\u{1F600}-\\u{1F64F}]+$', maxLength: 1 });
    expect(emoji.every((value) => [...(value as string)].length === 1)).toBe(true);
    const short = sample({ type: 'string', minLength: 1, maxLength: 2 }) as string[];
    expect(short.every((value) => [...value].length >= 1 && [...value].length <= 2)).toBe(true);
    expect(short.some((value) => [...value].length === 2)).toBe(true);
  });

  it('keeps generated text that matches a pattern, beyond the BMP too', () => {
    const values = sample({ type: 'string', pattern: '^[^<>]+$' }) as string[];
    expect(values.every((value) => /^[^<>]+$/u.test(value))).toBe(true);
    expect(values.some((value) => /[\u{10000}-\u{10FFFF}]/u.test(value))).toBe(true);
  });

  it('rejects patterns that are not regular expressions', () => {
    expect(() => compile({ type: 'string', pattern: '[' })).toThrow(/pattern "\["/);
    expect(() => compile({ type: 'string', minLength: 0.5 })).toThrow(/bound 0.5/);
  });

  it('generates text beyond ASCII', () => {
    const values = sample({ type: 'string' }) as string[];
    expect(values.some((value) => /[^\x20-\x7e]/u.test(value))).toBe(true);
  });

  it('compiles each component schema once', () => {
    const compiler = new SchemaCompiler({ A: { type: 'string' } }, false);
    expect(compiler.component('A')).toBe(compiler.component('A'));
  });

  it('reports the same error every time a component fails to compile', () => {
    const compiler = new SchemaCompiler({ A: { type: 'number' } }, false);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(() => compiler.component('A')).toThrow(/type "number"/);
    }
  });

  it('resolves references and favours the known values of open enums', () => {
    const components = { Kind: { type: 'string', enum: ['text', 'voice'] } };
    const open = {
      anyOf: [{ $ref: '#/components/schemas/Kind', description: 'x' }, { type: 'string' }],
    };
    const schema = { anyOf: [{ type: 'string', enum: ['text', 'voice'] }, { type: 'string' }] };
    const values = fc.sample(compile(schema), 1000);
    const known = values.filter((value) => value === 'text' || value === 'voice').length;
    // Three in four values are known ones; the bounds are about seven standard deviations.
    expect(known).toBeGreaterThan(650);
    expect(known).toBeLessThan(850);
    expect(sample({ oneOf: [open, { type: 'null' }] }, components)).toContain(null);
  });

  describe('in strict mode', () => {
    const strict = (schema: Schema, components: Record<string, Schema> = {}) =>
      fc.sample(compile(schema, components, true), 300);
    const open = { anyOf: [{ type: 'string' }, { type: 'string', enum: ['text', 'voice'] }] };

    it('keeps only the known values of open enums', () => {
      expect(new Set(strict(open))).toEqual(new Set(['text', 'voice']));
      const reversed = { anyOf: [...open.anyOf].reverse() };
      expect(new Set(strict(reversed))).toEqual(new Set(['text', 'voice']));
    });

    it('keeps every branch of other unions', () => {
      const integers = strict({ anyOf: [{ type: 'integer' }, { type: 'string', enum: ['a'] }] });
      expect(integers.some((value) => typeof value === 'number')).toBe(true);
      const enums = strict({
        anyOf: [
          { type: 'string', enum: ['a'] },
          { type: 'string', enum: ['b'] },
        ],
      });
      expect(new Set(enums)).toEqual(new Set(['a', 'b']));
      const values = strict({ anyOf: [{ type: 'string', enum: ['a'] }, { type: 'null' }] });
      expect(new Set(values)).toEqual(new Set(['a', null]));
      const three = strict({
        anyOf: [{ type: 'string', enum: ['a'] }, { type: 'string' }, { type: 'null' }],
      });
      expect(three).toContain(null);
      const strings = strict({ anyOf: [{ type: 'string' }, { type: 'string' }] }) as string[];
      expect(strings.some((value) => value !== 'text' && value.length > 1)).toBe(true);
    });

    it('names the location of an unsupported known-value branch', () => {
      const schema = { anyOf: [{ type: 'string' }, { type: 'string', enum: [1] }] };
      expect(() => compile(schema, {}, true)).toThrow(/^#\/test\/anyOf\/1: unsupported/);
    });

    it('drops null from optional properties only', () => {
      const components = { Info: { type: 'object', properties: {} } };
      const schema = {
        type: 'object',
        required: ['needed'],
        properties: {
          needed: { type: ['integer', 'null'] },
          count: { type: ['integer', 'null'] },
          both: { type: ['integer', 'string', 'null'] },
          info: { oneOf: [{ $ref: '#/components/schemas/Info' }, { type: 'null' }] },
          plain: { type: 'string' },
          union: { oneOf: [{ type: 'integer' }, { type: 'string' }] },
        },
      };
      const values = strict(schema, components) as Record<string, unknown>[];
      const optional = ['count', 'both', 'info', 'plain', 'union'];
      expect(values.some((value) => value.needed === null)).toBe(true);
      expect(values.every((value) => optional.every((key) => value[key] !== null))).toBe(true);
      expect(values.some((value) => typeof value.both === 'string')).toBe(true);
      expect(values.some((value) => typeof value.union === 'string')).toBe(true);
      expect(values.some((value) => typeof value.info === 'object')).toBe(true);
    });
  });

  it.each<[string, Schema, Record<string, Schema>?]>([
    ['keyword "format"', { type: 'string', format: 'email' }],
    ['keyword "format"', { type: 'string', format: 'uri' }],
    ['keyword "additionalProperties"', { type: 'object', additionalProperties: false }],
    ['keyword "minItems"', { type: 'array', items: { type: 'string' }, minItems: 1 }],
    ['keyword "exclusiveMinimum"', { type: 'integer', exclusiveMinimum: 0 }],
    ['keyword "const"', { const: 1 }],
    ['keyword "allOf"', { allOf: [{ type: 'string' }] }],
    ['keyword "nullable"', { $ref: '#/components/schemas/A', nullable: true, description: '' }],
    ['type "number"', { type: 'number' }],
    ['type ["number","null"]', { type: ['number', 'null'] }],
    ['type []', { type: [] }],
    ['type undefined', {}],
    ['integer format "uint8"', { type: 'integer', format: 'uint8' }],
    ['integer format ["int32"]', { type: 'integer', format: ['int32'] }],
    ['type [["string"]]', { type: [['string']] }],
    ['integer bound 0.5', { type: 'integer', minimum: 0.5 }],
    ['enum other than', { type: 'string', enum: [1, 2] }],
    ['enum other than', { type: 'string', enum: [] }],
    ['enum other than', { type: 'string', enum: ['a', 1] }],
    ['$ref 5', { $ref: 5 }],
    ['schema null', { type: 'array', items: null }],
    ['type "toString"', { type: 'toString' }],
    ['integer format "constructor"', { type: 'integer', format: 'constructor' }],
    ['enum other than', { enum: ['a'] }],
    ['anyOf without branches', { anyOf: [] }],
    ['oneOf without branches', { oneOf: {} }],
    ['schema 3', { anyOf: [3] }],
    ['schema undefined', { type: 'array' }],
    ['required ["b"]', { type: 'object', required: ['b'], properties: { a: { type: 'null' } } }],
    ['$ref "#/definitions/A"', { $ref: '#/definitions/A' }],
    ['(no such component schema)', { $ref: '#/components/schemas/Missing' }],
    [
      '(recursive reference)',
      { $ref: '#/components/schemas/Node' },
      { Node: { type: 'array', items: { $ref: '#/components/schemas/Node' } } },
    ],
  ])('throws on unsupported %s', (construct, schema, components) => {
    expect(() => compile(schema, components)).toThrow(construct.replace(/ other than$/, ''));
  });

  it.each([
    [{ type: 'object', properties: { inner: { type: 'number' } } }, '/properties/inner'],
    [{ type: 'object', properties: [] }, '/properties'],
    [{ type: 'array', items: { type: 'array', items: 1 } }, '/items/items'],
    [{ type: 'array', items: { type: 'number' } }, '/items'],
    [{ anyOf: [{ type: 'null' }, { type: 'number' }] }, '/anyOf/1'],
  ])('names the location of an unsupported construct in %j', (schema, location) => {
    const error = catchError(() => new SchemaCompiler({ Outer: schema }, false).component('Outer'));
    expect(error?.name).toBe('UnsupportedSchemaError');
    expect(error?.message).toMatch(
      new RegExp(`^#/components/schemas/Outer${location}: unsupported`),
    );
  });
});

function catchError(run: () => unknown): Error | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error : undefined;
  }
  return undefined;
}
