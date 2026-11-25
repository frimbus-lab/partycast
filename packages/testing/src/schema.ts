// The component schemas of docs/spec/openapi.json, which the server generates from
// its Rust types. Regenerating the document (`mise run openapi:generate`) updates
// both the factories and the `SchemaName` type.

import openapi from '../../../docs/spec/openapi.json' with { type: 'json' };

/** Name of a component schema, e.g. `'Member'`. */
export type SchemaName = keyof typeof openapi.components.schemas;

/** A JSON Schema object, before the factory checks which keywords it uses. */
export type Schema = Readonly<Record<string, unknown>>;

/** Component schemas by name; `$ref`s point into this map. */
export type Components = Readonly<Record<string, Schema>>;

const REF_PREFIX = '#/components/schemas/';

export const components: Components = openapi.components.schemas;

export const schemaNames = Object.keys(components) as SchemaName[];

/** The component name a `$ref` points to; only local component references are supported. */
export function refName(ref: unknown, path: string): string {
  if (typeof ref !== 'string' || !ref.startsWith(REF_PREFIX)) {
    throw new UnsupportedSchemaError(path, `$ref ${JSON.stringify(ref)}`);
  }
  return ref.slice(REF_PREFIX.length);
}

export function isSchema(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Thrown for any schema construct the factories do not understand, rather than guessing. */
export class UnsupportedSchemaError extends Error {
  constructor(path: string, construct: string) {
    super(`${path}: unsupported schema construct ${construct}; teach packages/testing about it`);
    this.name = 'UnsupportedSchemaError';
  }
}
