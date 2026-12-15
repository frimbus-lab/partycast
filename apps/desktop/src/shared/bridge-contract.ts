// How the bridge between the main process and the app's main window is declared. One
// contract (`api.ts`) has a group for each part of `window.partycast`, and an entry for
// each of its members. Everything else derives from it: the page's API (`ApiOf`), which
// the preload script builds (`bridge-page.ts`); the handlers the main process must
// register (`HandlersOf`, `main/bridge.ts`); the events it may send (`EventChannel`); and
// every channel name, `<group>:<entry>`. Adding a call is one entry here, its handler
// and its caller.

/** A request the page makes and the main process answers. */
export interface CallEntry<Args extends readonly unknown[], Result, FromWindow extends boolean> {
  readonly kind: 'call';
  /** Whether the handler is told which window asks, to answer for that window alone. */
  readonly fromWindow: FromWindow;
  /** Checks the answer in the preload script, before the page gets it. */
  readonly read?: (answer: unknown) => Result;
  /** Never set: carries the types. */
  readonly types?: { readonly args: Args; readonly result: Result };
}

/** Something the main process tells the page, which subscribes with a listener. */
export interface EventEntry<Payload extends readonly unknown[]> {
  readonly kind: 'event';
  /** Checks what arrived in the preload script; the page never hears what fails. */
  readonly check?: (value: unknown) => boolean;
  /** Never set: carries the type. */
  readonly types?: { readonly payload: Payload };
}

/** An event that carries nothing but leads to a call; see `taking`. */
export interface TakingEntry<Call extends string> {
  readonly kind: 'taking';
  readonly call: Call;
}

/** An event the main process waits on; see `awaited`. */
export interface AwaitedEntry {
  readonly kind: 'awaited';
}

type AnyCall = CallEntry<readonly unknown[], unknown, boolean>;
export type Entry = AnyCall | EventEntry<readonly unknown[]> | TakingEntry<string> | AwaitedEntry;
export type Group = Readonly<Record<string, Entry>>;
export type Contract = Readonly<Record<string, Group>>;

/**
 * `T` as written or defaulted, never inferred from where an entry is used: `satisfies Group`
 * would otherwise widen `call()` to any arguments and any answer.
 */
type Written<T> = [T][T extends unknown ? 0 : never];

/**
 * A call: `call<[origin: string], Result<null>>()` is `(origin: string) => Promise<Result<null>>`
 * for the page. The main process's handler gets the arguments as `unknown` and checks them
 * (ADR 0008). `read`, if given, checks the answer in the preload script.
 */
export function call<Args extends readonly unknown[] = [], Result = void>(
  read?: (answer: unknown) => Result,
): CallEntry<Written<Args>, Written<Result>, false> {
  return read ? { kind: 'call', fromWindow: false, read } : { kind: 'call', fromWindow: false };
}

/** A call whose handler is given the window that asks before the arguments. */
export function windowCall<Args extends readonly unknown[] = [], Result = void>(): CallEntry<
  Written<Args>,
  Written<Result>,
  true
> {
  return { kind: 'call', fromWindow: true };
}

/**
 * An event: `event<[status: ClientStatus]>(isClientStatus)` is
 * `(listener: (status: ClientStatus) => void) => () => void` for the page, the result
 * removing the listener. It carries one value or none. With `check`, the preload script
 * drops an event whose value fails it.
 */
export function event<Payload extends readonly [unknown?] = []>(
  check?: (value: unknown) => value is Payload[0],
): EventEntry<Written<Payload>> {
  return check ? { kind: 'event', check } : { kind: 'event' };
}

/**
 * An event that says something waits in the main process, and carries nothing. On each,
 * if anyone listens, the preload script makes the call named, of the same group, once,
 * and hands every listener what it answers, unless that is `null`.
 */
export function taking<Call extends string>(name: Call): TakingEntry<Call> {
  return { kind: 'taking', call: name };
}

/**
 * An event the main process waits on: each listener returns a promise, and once all have
 * settled the preload script says so on the same channel, which the entry's handler in
 * the main process hears.
 */
export function awaited(): AwaitedEntry {
  return { kind: 'awaited' };
}

/** The channel of a call or an event. */
export const channelOf = (group: string, entry: string): string => `${group}:${entry}`;

type Subscribe<Listener> = (listener: Listener) => () => void;

type AnswerOf<G, Name> = Name extends keyof G
  ? G[Name] extends CallEntry<readonly unknown[], infer Result, boolean>
    ? Result
    : never
  : never;

type Member<E, G> =
  E extends CallEntry<infer Args extends readonly unknown[], infer Result, boolean>
    ? (...args: Args) => Promise<Result>
    : E extends EventEntry<infer Payload extends readonly unknown[]>
      ? Subscribe<(...payload: Payload) => void>
      : E extends TakingEntry<infer Name>
        ? Subscribe<(taken: NonNullable<AnswerOf<G, Name>>) => void>
        : E extends AwaitedEntry
          ? Subscribe<() => Promise<void>>
          : never;

/** What a group of the contract is for the page. */
export type ApiOf<G> = { readonly [Name in keyof G]: Member<G[Name], G> };

/** What a whole contract is for the page: `window.partycast`. */
export type BridgeApi<C> = { readonly [Name in keyof C]: ApiOf<C[Name]> };

/** The renderer is untrusted: a handler gets each argument as `unknown`. */
type Unchecked<Args extends readonly unknown[]> = { [Index in keyof Args]: unknown };

type Handler<E, Sender> =
  E extends CallEntry<infer Args extends readonly unknown[], infer Result, infer FromWindow>
    ? FromWindow extends true
      ? (sender: Sender, ...args: Unchecked<Args>) => Result | Promise<Result>
      : (...args: Unchecked<Args>) => Result | Promise<Result>
    : () => void;

type Handled<G> = {
  [Name in keyof G]: G[Name] extends AnyCall | AwaitedEntry ? Name : never;
}[keyof G];

/**
 * The handlers the main process owes a group: one for each call, and one for each
 * `awaited` event, run when the page has answered it. `Sender` is the window that asks.
 */
export type HandlersOf<G, Sender = never> = {
  readonly [Name in Handled<G>]: Handler<G[Name], Sender>;
};

type Sent<G> = { [Name in keyof G]: G[Name] extends AnyCall ? never : Name }[keyof G];

/** The channels of the events a contract's main process sends. */
export type EventChannel<C> = {
  [Name in keyof C & string]: `${Name}:${Sent<C[Name]> & string}`;
}[keyof C & string];

/** What the event on `Channel` carries, as arguments. */
export type EventPayload<C, Channel> = Channel extends `${infer G}:${infer Name}`
  ? G extends keyof C
    ? Name extends keyof C[G]
      ? C[G][Name] extends EventEntry<infer Payload extends readonly unknown[]>
        ? Payload
        : []
      : never
    : never
  : never;
