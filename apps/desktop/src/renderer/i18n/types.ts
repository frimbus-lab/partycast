// The shape of a message dictionary, derived from the English source. `en.ts` is the
// source of keys; every other locale is typed `Dictionary`, so a missing or extra key
// fails to compile. Placeholders are `{name}`; plural messages take `{count}`.

import type { en } from './en';

/** Plural forms keyed by `Intl.PluralRules` category; `other` is the fallback. */
export interface PluralForms {
  readonly zero?: string;
  readonly one?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
  readonly other: string;
}

type Source = typeof en;

/** `T` with every message widened to `string` or `PluralForms`: what a locale provides. */
type Widen<T> = {
  readonly [K in keyof T]: T[K] extends string
    ? string
    : T[K] extends { readonly other: string }
      ? PluralForms
      : Widen<T[K]>;
};

export type Dictionary = Widen<Source>;

/** Dotted paths to every message, e.g. `join.submit`. */
type Paths<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string | { readonly other: string }
    ? `${Prefix}${K}`
    : Paths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type MessageKey = Paths<Source>;

type At<T, Path extends string> = Path extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T
    ? At<T[Head], Rest>
    : never
  : Path extends keyof T
    ? T[Path]
    : never;

type Placeholders<S> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Placeholders<Rest>
  : never;

type Value = string | number;

/** The parameters message `K` needs: its placeholders, plus `count` for plurals. */
export type MessageParams<K extends MessageKey> =
  At<Source, K> extends { readonly other: infer Other }
    ? { readonly count: number } & { readonly [P in Exclude<Placeholders<Other>, 'count'>]: Value }
    : [Placeholders<At<Source, K>>] extends [never]
      ? undefined
      : { readonly [P in Placeholders<At<Source, K>>]: Value };

/** `t(key)` for messages without placeholders, `t(key, params)` for the rest. */
export type ParamsArgument<K extends MessageKey> =
  MessageParams<K> extends undefined ? [] : [params: MessageParams<K>];

export type Translate = <K extends MessageKey>(key: K, ...params: ParamsArgument<K>) => string;
