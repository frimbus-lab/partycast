// A versioned JSON file in the profile, the way the main process keeps what it must
// remember: `{ "version": n, ...contents }` and a newline, written atomically and readable
// only by its owner. A file is read whole or not at all: one that is not JSON, of another
// version, or out of shape is unrecognized, set aside for the person or a later version,
// and its owner starts from nothing. A missing file is not an error, and an error reading
// one is never hidden.

import { rename } from 'node:fs/promises';

import type { z } from 'zod';

import { readOptionalFile, writePrivateFile } from './private-file';

/** Where a document is kept; the production adapter is `privateStorage`. */
export interface DocumentStorage {
  /** The stored text, or `undefined` if nothing has been stored yet. */
  read(): Promise<string | undefined>;
  /** Replaces the stored text atomically, readable only by the user where possible. */
  write(text: string): Promise<void>;
  /** Moves an unreadable file aside, keeping it for the person or a later version. */
  setAside(): Promise<void>;
}

export interface DocumentOptions<T> {
  /** What the file holds, for errors and warnings: "revocation queue". */
  readonly name: string;
  readonly version: number;
  /** The contents beside `version`. An object schema drops the keys it does not name. */
  readonly schema: z.ZodType<T>;
  /** Written on one line, for a file that grows long; indented by two spaces otherwise. */
  readonly compact?: true;
  /**
   * An unrecognized file stays where it is, for the next write to replace, instead of
   * being set aside: for a file whose loss costs nothing worth keeping.
   */
  readonly replaceDamaged?: true;
}

/** How one kind of document is written and read back. */
export interface DocumentFormat<T> {
  readonly replaceDamaged: boolean;
  serialize(contents: T): string;
  /** The contents of `text`. Throws `UnrecognizedDocumentError` unless every part is valid. */
  parse(text: string): T;
}

/** The file is not one this version can read: damaged, or from another version. */
export class UnrecognizedDocumentError extends Error {
  override readonly name = 'UnrecognizedDocumentError';
}

export function documentFormat<T extends object>(options: DocumentOptions<T>): DocumentFormat<T> {
  const { name, version, schema, replaceDamaged = false } = options;
  const refuse = (why: string): never => {
    throw new UnrecognizedDocumentError(`Unrecognized ${name} file (${why})`);
  };
  return {
    replaceDamaged,
    serialize: (contents) =>
      `${JSON.stringify({ version, ...contents }, null, options.compact ? undefined : 2)}\n`,
    parse: (text) => {
      const { version: stored, ...fields } = parseObject(text) ?? refuse('not a JSON object');
      if (stored !== version) {
        refuse(`not version ${version}`);
      }
      const parsed = schema.safeParse(fields);
      return parsed.success ? parsed.data : refuse(firstIssue(parsed.error));
    },
  };
}

/** A document as it was found, and the way to replace it. */
export interface Document<T> {
  /** What the file held; `undefined` if there was none, or none this version can read. */
  readonly stored: T | undefined;
  write(contents: T): Promise<void>;
}

/** Reads the document in `storage`, warning of an unrecognized one and setting it aside. */
export async function openDocument<T>(
  storage: DocumentStorage,
  format: DocumentFormat<T>,
): Promise<Document<T>> {
  const write = (contents: T) => storage.write(format.serialize(contents));
  const text = await storage.read();
  try {
    return { stored: text === undefined ? undefined : format.parse(text), write };
  } catch (error) {
    if (!(error instanceof UnrecognizedDocumentError)) {
      throw error;
    }
    if (format.replaceDamaged) {
      console.warn(`${error.message}; starting it again`);
    } else {
      console.warn(`${error.message}; setting it aside`);
      await storage.setAside();
    }
    return { stored: undefined, write };
  }
}

/** A private file in the profile, which an unreadable copy is moved aside from. */
export function privateStorage(file: string): DocumentStorage {
  return {
    read: () => readOptionalFile(file),
    write: (text) => writePrivateFile(file, text),
    setAside: async () => {
      const aside = `${file}.corrupt-${Date.now()}`;
      await rename(file, aside);
      console.warn(`Moved ${file} aside to ${aside}`);
    },
  };
}

/** Where the contents first break the schema, and how; never the value itself. */
function firstIssue(error: z.ZodError): string {
  const [issue] = error.issues;
  const where = issue?.path.map(String).join('.');
  return [where, issue?.message].filter(Boolean).join(': ');
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
