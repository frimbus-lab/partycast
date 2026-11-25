// Independent validation of factory output: Ajv implements JSON Schema 2020-12, the
// dialect of OpenAPI 3.1. The strict document is derived here, separately from the
// compiler, by the rule the ts-rs types follow.

import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020';

import openapi from '../../../../docs/spec/openapi.json' with { type: 'json' };
import type { SchemaName } from '../schema';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Open enums keep only their known values; optional properties lose `null`. */
function strict(schema: unknown, optional = false): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item) => strict(item));
  }
  if (!isObject(schema)) {
    return schema;
  }
  const branches = Array.isArray(schema.anyOf) ? schema.anyOf : [];
  const known = branches.find((branch) => isObject(branch) && 'enum' in branch);
  if (branches.length === 2 && known) {
    return known;
  }
  const required = Array.isArray(schema.required) ? schema.required : [];
  const result: Json = {};
  for (const [key, value] of Object.entries(schema)) {
    result[key] =
      key === 'properties' && isObject(value) ? properties(value, required) : strict(value);
  }
  return optional ? withoutNull(result) : result;
}

function properties(value: Json, required: unknown[]): Json {
  return Object.fromEntries(
    Object.entries(value).map(([key, property]) => [
      key,
      strict(property, !required.includes(key)),
    ]),
  );
}

function withoutNull(schema: Json): Json {
  const notNull = (branch: unknown) => !(isObject(branch) && branch.type === 'null');
  if (Array.isArray(schema.type)) {
    return { ...schema, type: schema.type.filter((type) => type !== 'null') };
  }
  return Array.isArray(schema.oneOf) ? { ...schema, oneOf: schema.oneOf.filter(notNull) } : schema;
}

function compileDocument(id: string, components: unknown): Ajv2020 {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  ajv.addFormat('int32', {
    type: 'number',
    validate: (n) => Number.isInteger(n) && n >= -(2 ** 31) && n < 2 ** 31,
  });
  ajv.addFormat('int64', { type: 'number', validate: Number.isSafeInteger });
  ajv.addVocabulary(['components']);
  ajv.addSchema({ $id: id, components });
  return ajv;
}

const documents = {
  wire: compileDocument('wire', openapi.components),
  strict: compileDocument('strict', strict(openapi.components)),
};

/** A validator for schema `name` of the wire or strict document. */
export function validator(mode: 'strict' | 'wire', name: SchemaName): ValidateFunction {
  const validate = documents[mode].getSchema(`${mode}#/components/schemas/${name}`);
  if (!validate) {
    throw new Error(`Ajv could not compile ${name}`);
  }
  return validate;
}

/** Ajv's description of the last validation errors. */
export const errorsText = (validate: ValidateFunction): string =>
  documents.wire.errorsText(validate.errors);
