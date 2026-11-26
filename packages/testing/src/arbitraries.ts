// Translates the JSON Schema subset used by docs/spec/openapi.json into fast-check
// arbitraries. Every keyword is either handled or rejected; nothing is guessed.

import { fc } from '@fast-check/vitest';

import { type Components, isSchema, refName, type Schema, UnsupportedSchemaError } from './schema';

type Arb = fc.Arbitrary<unknown>;

/** Keywords that only document a schema and never constrain values. */
const ANNOTATIONS = new Set(['description', 'title']);

/** Keywords each part of `compile` understands, by the `type` they apply to. */
const KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  string: ['minLength', 'maxLength', 'pattern'],
  integer: ['minimum', 'maximum', 'format'],
  array: ['items'],
  object: ['properties', 'required'],
  // Stryker disable next-line ArrayDeclaration: allowing a keyword no schema uses changes nothing
  boolean: [],
  // Stryker disable next-line ArrayDeclaration: allowing a keyword no schema uses changes nothing
  null: [],
};

/** Every keyword the compiler understands somewhere; anything else is rejected at once. */
const KNOWN_KEYWORDS: readonly string[] = [
  ...Object.values(KEYWORDS).flat(),
  ...['$ref', 'anyOf', 'oneOf', 'enum', 'type'],
];

const INTEGER_FORMATS: Readonly<Record<string, readonly [number, number]>> = {
  int32: [-(2 ** 31), 2 ** 31 - 1],
  int64: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};

/** Known values of an open enum are generated this many times as often as unknown ones. */
const KNOWN_VALUE_WEIGHT = 3;

/** Compiles component schemas lazily, so `$ref`s resolve in any order. */
export class SchemaCompiler {
  private readonly cache = new Map<string, Arb>();
  private readonly compiling = new Set<string>();

  /**
   * Without `strict`, values cover everything the schemas allow. With it, they have the
   * ts-rs types: only the known values of open enums, and optional properties that are
   * absent rather than `null`.
   */
  constructor(
    private readonly components: Components,
    private readonly strict: boolean,
  ) {}

  /** The arbitrary for a component schema. Throws `UnsupportedSchemaError` on unknown constructs. */
  component(name: string): Arb {
    const cached = this.cache.get(name);
    if (cached) {
      return cached;
    }
    const path = `#/components/schemas/${name}`;
    const schema = this.components[name];
    if (!schema) {
      throw new UnsupportedSchemaError(path, '(no such component schema)');
    }
    if (this.compiling.has(name)) {
      throw new UnsupportedSchemaError(path, '(recursive reference)');
    }
    this.compiling.add(name);
    try {
      const arbitrary = this.compile(schema, path);
      this.cache.set(name, arbitrary);
      return arbitrary;
    } finally {
      this.compiling.delete(name);
    }
  }

  /** The arbitrary for any schema object, with `path` used in error messages. */
  compile(schema: Schema, path: string): Arb {
    checkKeywords(schema, KNOWN_KEYWORDS, path);
    if ('$ref' in schema) {
      checkKeywords(schema, ['$ref'], path);
      return this.component(refName(schema.$ref, path));
    }
    if ('anyOf' in schema || 'oneOf' in schema) {
      return this.union(schema, path);
    }
    if ('enum' in schema) {
      return enumeration(schema, path);
    }
    const types = typeList(schema.type, path);
    checkKeywords(
      schema,
      // Stryker disable next-line ArrayDeclaration: unreachable, typeList() accepts only KEYWORDS
      ['type', ...types.flatMap((type) => ownValue(KEYWORDS, type) ?? [])],
      path,
    );
    return fc.oneof(...types.map((type) => this.typed(type, schema, path)));
  }

  /** `anyOf` and `oneOf` generate from one branch at a time; enum branches are favoured. */
  private union(schema: Schema, path: string): Arb {
    const keyword = 'anyOf' in schema ? 'anyOf' : 'oneOf';
    checkKeywords(schema, [keyword], path);
    const branches = schema[keyword];
    if (!Array.isArray(branches) || branches.length === 0) {
      throw new UnsupportedSchemaError(path, `${keyword} without branches`);
    }
    const known = this.strict ? openEnumValues(branches) : undefined;
    if (known) {
      return this.compile(known, `${path}/${keyword}/${branches.indexOf(known)}`);
    }
    return fc.oneof(
      ...branches.map((branch: unknown, index) => {
        const at = `${path}/${keyword}/${index}`;
        const weight = isSchema(branch) && 'enum' in branch ? KNOWN_VALUE_WEIGHT : 1;
        return { arbitrary: this.compile(asSchema(branch, at), at), weight };
      }),
    );
  }

  private typed(type: string, schema: Schema, path: string): Arb {
    switch (type) {
      case 'string':
        return string(schema, path);
      case 'integer':
        return integer(schema, path);
      case 'array':
        return fc.array(this.compile(asSchema(schema.items, `${path}/items`), `${path}/items`));
      case 'object':
        return this.object(schema, path);
      case 'boolean':
        return fc.boolean();
      default:
        return fc.constant(null);
    }
  }

  /** Required properties are always present; optional ones are sometimes absent. */
  private object(schema: Schema, path: string): Arb {
    const properties = asSchema(schema.properties ?? {}, `${path}/properties`);
    const required = schema.required ?? [];
    if (!Array.isArray(required) || !required.every((key) => Object.hasOwn(properties, key))) {
      throw new UnsupportedSchemaError(path, `required ${JSON.stringify(required)}`);
    }
    const model: Record<string, Arb> = {};
    for (const [key, value] of Object.entries(properties)) {
      const at = `${path}/properties/${key}`;
      const property = asSchema(value, at);
      const optional = !required.includes(key);
      model[key] = this.compile(this.strict && optional ? withoutNull(property) : property, at);
    }
    return fc.record(model, { requiredKeys: required as string[] });
  }
}

/** The enum branch of an open enum: `anyOf` a string enum and any other string. */
function openEnumValues(branches: unknown[]): Schema | undefined {
  const [first, second, ...rest] = branches;
  const isEnum = (branch: unknown) => isSchema(branch) && 'enum' in branch;
  const isString = (branch: unknown) =>
    isSchema(branch) && !('enum' in branch) && branch.type === 'string';
  if (rest.length > 0 || !isSchema(first) || !isSchema(second)) {
    return undefined;
  }
  if (isEnum(first) && isString(second)) {
    return first;
  }
  return isEnum(second) && isString(first) ? second : undefined;
}

/** `schema` without its `null` alternative, in either form the document uses. */
function withoutNull(schema: Schema): Schema {
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((type) => type !== 'null');
    return { ...schema, type: types };
  }
  const branches = schema.oneOf ?? schema.anyOf;
  if (!Array.isArray(branches)) {
    return schema;
  }
  const kept = branches.filter((branch) => !(isSchema(branch) && branch.type === 'null'));
  return kept.length === 1 && isSchema(kept[0]) ? kept[0] : schema;
}

/**
 * Lengths count code points, as JSON Schema does; `pattern` is a Unicode regular expression.
 * Text comes in graphemes, cut to `maxLength` code points. With a pattern, text that matches
 * it is kept, so values still include emoji and other characters outside the BMP, and any
 * other text is replaced by a string generated from the pattern.
 */
function string(schema: Schema, path: string): Arb {
  const min = bound(schema.minLength, 0, path);
  const max = bound(schema.maxLength, Number.MAX_SAFE_INTEGER, path);
  const cut = (value: string) => [...value].slice(0, max).join('');
  const text = fc.string({ unit: 'grapheme', minLength: min, maxLength: max }).map(cut);
  if (schema.pattern === undefined) {
    return text;
  }
  const regex = pattern(schema.pattern, path);
  const fits = (value: string) => {
    const length = [...value].length;
    return length >= min && length <= max;
  };
  const matching = fc.stringMatching(regex).filter(fits);
  return fc
    .tuple(text, matching)
    .map(([candidate, fallback]) => (regex.test(candidate) ? candidate : fallback));
}

function pattern(source: unknown, path: string): RegExp {
  try {
    return new RegExp(source as string, 'u');
  } catch {
    throw new UnsupportedSchemaError(path, `pattern ${JSON.stringify(source)}`);
  }
}

/** Integers without a `format` stay within JavaScript's safe range, like `int64`. */
function integer(schema: Schema, path: string): Arb {
  const format = schema.format ?? 'int64';
  const range = typeof format === 'string' ? ownValue(INTEGER_FORMATS, format) : undefined;
  if (!range) {
    throw new UnsupportedSchemaError(path, `integer format ${JSON.stringify(format)}`);
  }
  const min = Math.max(range[0], bound(schema.minimum, range[0], path));
  const max = Math.min(range[1], bound(schema.maximum, range[1], path));
  return fc.integer({ min, max });
}

function bound(value: unknown, fallback: number, path: string): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isSafeInteger(value)) {
    throw new UnsupportedSchemaError(path, `integer bound ${JSON.stringify(value)}`);
  }
  return value as number;
}

function enumeration(schema: Schema, path: string): Arb {
  checkKeywords(schema, ['enum', 'type'], path);
  const values = schema.enum;
  const strings = Array.isArray(values) && values.every((value) => typeof value === 'string');
  if (!strings || values.length === 0 || schema.type !== 'string') {
    throw new UnsupportedSchemaError(path, 'enum other than a non-empty list of strings');
  }
  return fc.constantFrom(...(values as string[]));
}

function typeList(type: unknown, path: string): string[] {
  const types = Array.isArray(type) ? type : [type];
  if (
    types.length === 0 ||
    !types.every((t) => typeof t === 'string' && Object.hasOwn(KEYWORDS, t))
  ) {
    throw new UnsupportedSchemaError(path, `type ${JSON.stringify(type)}`);
  }
  return types as string[];
}

function checkKeywords(schema: Schema, allowed: readonly string[], path: string): void {
  for (const keyword of Object.keys(schema)) {
    if (!allowed.includes(keyword) && !ANNOTATIONS.has(keyword)) {
      throw new UnsupportedSchemaError(path, `keyword "${keyword}"`);
    }
  }
}

/** `record[key]` without inherited properties such as `constructor`. */
function ownValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function asSchema(value: unknown, path: string): Schema {
  if (!isSchema(value)) {
    throw new UnsupportedSchemaError(path, `schema ${JSON.stringify(value)}`);
  }
  return value;
}
