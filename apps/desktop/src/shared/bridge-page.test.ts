import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  awaited,
  type BridgeApi,
  type Contract,
  call,
  type EventChannel,
  type EventPayload,
  event,
  type HandlersOf,
  taking,
  windowCall,
} from './bridge-contract';
import { type PagePort, pageApi } from './bridge-page';

const isCount = (value: unknown): value is number => typeof value === 'number';

const contract = {
  links: {
    open: call<[link: string, label?: string], boolean>(),
    count: call<[], number>((answer) => (isCount(answer) ? answer : 0)),
    take: call<[], string | null>(),
    resize: windowCall<[width: number]>(),
    onLink: taking('take'),
    onChange: event(),
    onCount: event<[count: number]>(isCount),
    onState: event<[state: string]>(),
    onLeaving: awaited(),
  },
  other: { ping: call() },
} satisfies Contract;

type Links = (typeof contract)['links'];

/** A port that records what the page invokes, answers it, and plays the main process's events. */
function fakePort(answer: (channel: string) => Promise<unknown> = () => Promise.resolve(null)) {
  const listening = new Map<string, (event: unknown, ...payload: unknown[]) => void>();
  const invoke = vi.fn((channel: string, ..._args: unknown[]) => answer(channel));
  const port: PagePort = { invoke, on: (channel, listener) => listening.set(channel, listener) };
  return {
    port,
    invoke,
    send: (channel: string, ...payload: unknown[]) => listening.get(channel)?.({}, ...payload),
  };
}

describe("the page's side of a bridge contract", () => {
  it('has a member for every entry of every group, typed from the contract', () => {
    const api = pageApi(contract, fakePort().port);
    expect(Object.keys(api)).toEqual(['links', 'other']);
    expect(Object.keys(api.links)).toEqual(Object.keys(contract.links));
    expectTypeOf(api).toEqualTypeOf<BridgeApi<typeof contract>>();
    expectTypeOf(api.links.open).toEqualTypeOf<
      (link: string, label?: string) => Promise<boolean>
    >();
    expectTypeOf(api.links.resize).toEqualTypeOf<(width: number) => Promise<void>>();
    expectTypeOf(api.other.ping).toEqualTypeOf<() => Promise<void>>();
    expectTypeOf(api.links.onChange).toEqualTypeOf<(listener: () => void) => () => void>();
    expectTypeOf(api.links.onCount).toEqualTypeOf<
      (listener: (count: number) => void) => () => void
    >();
    expectTypeOf(api.links.onLink).toEqualTypeOf<
      (listener: (taken: string) => void) => () => void
    >();
    expectTypeOf(api.links.onLeaving).toEqualTypeOf<
      (listener: () => Promise<void>) => () => void
    >();
  });

  it('invokes the channel named after the group and the entry, with the arguments', async () => {
    const { port, invoke } = fakePort(() => Promise.resolve(true));
    const api = pageApi(contract, port);
    expect(await api.links.open('a link', 'a label')).toBe(true);
    await api.other.ping();
    expect(invoke.mock.calls).toEqual([['links:open', 'a link', 'a label'], ['other:ping']]);
  });

  it('checks an answer the entry says how to read', async () => {
    const answers = ['many', 3];
    const api = pageApi(contract, fakePort(() => Promise.resolve(answers.shift())).port);
    expect([await api.links.count(), await api.links.count()]).toEqual([0, 3]);
  });

  it('hands each event to every listener until it is removed', () => {
    const { port, send } = fakePort();
    const api = pageApi(contract, port);
    const [first, second, state] = [vi.fn(), vi.fn(), vi.fn()];
    const remove = api.links.onChange(first);
    api.links.onChange(second);
    api.links.onState(state);
    send('links:onChange');
    remove();
    send('links:onChange');
    send('links:onState', 'open', 'ignored');
    expect(first).toHaveBeenCalledExactlyOnceWith();
    expect(second.mock.calls).toEqual([[], []]);
    expect(state).toHaveBeenCalledExactlyOnceWith('open');
  });

  it('drops an event whose value fails the check of its entry', () => {
    const { port, send } = fakePort();
    const listener = vi.fn();
    pageApi(contract, port).links.onCount(listener);
    send('links:onCount', 'three');
    send('links:onCount');
    send('links:onCount', 3);
    expect(listener).toHaveBeenCalledExactlyOnceWith(3);
  });

  it('takes what an event says waits, once, for every listener', async () => {
    const waiting: (string | null)[] = ['a link', null];
    const { port, invoke, send } = fakePort(() => Promise.resolve(waiting.shift() ?? null));
    const api = pageApi(contract, port);
    send('links:onLink');
    expect(invoke).not.toHaveBeenCalled();
    const taken = new Promise<string>((resolve) => api.links.onLink(resolve));
    const other = vi.fn();
    api.links.onLink(other);
    send('links:onLink');
    expect(await taken).toBe('a link');
    send('links:onLink');
    await invoke.mock.results[1]?.value;
    expect(invoke.mock.calls).toEqual([['links:take'], ['links:take']]);
    expect(other).toHaveBeenCalledExactlyOnceWith('a link');
  });

  it('logs a take that fails, and tells no listener', async () => {
    const logged = new Promise<unknown[]>((resolve) => {
      vi.spyOn(console, 'error').mockImplementation((...args) => resolve(args));
    });
    const failure = new Error('gone');
    const { port, send } = fakePort(() => Promise.reject(failure));
    const listener = vi.fn();
    pageApi(contract, port).links.onLink(listener);
    send('links:onLink');
    expect(await logged).toEqual(['Could not take what links:onLink announced', failure]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('answers an awaited event once every listener has settled, even one that failed', async () => {
    let answered: (channel: string) => void = () => undefined;
    const answer = new Promise<string>((resolve) => {
      answered = resolve;
    });
    const { port, invoke, send } = fakePort((channel) => Promise.resolve(answered(channel)));
    const api = pageApi(contract, port);
    let leave: () => void = () => undefined;
    api.links.onLeaving(() => new Promise<void>((resolve) => (leave = resolve)));
    api.links.onLeaving(() => Promise.reject(new Error('could not leave')));
    send('links:onLeaving');
    expect(invoke).not.toHaveBeenCalled();
    leave();
    expect(await answer).toBe('links:onLeaving');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('links:onLeaving');
  });

  it('logs an answer to an awaited event that the main process refuses', async () => {
    const logged = new Promise<unknown[]>((resolve) => {
      vi.spyOn(console, 'error').mockImplementation((...args) => resolve(args));
    });
    const failure = new Error('refused');
    const { port, send } = fakePort(() => Promise.reject(failure));
    pageApi(contract, port).links.onLeaving(() => Promise.resolve());
    send('links:onLeaving');
    expect(await logged).toEqual(['Could not answer links:onLeaving', failure]);
  });

  it('refuses a contract whose event takes what is not a call of its group', () => {
    const broken = { links: { onLink: taking('onChange'), onChange: event() } } satisfies Contract;
    expect(() => pageApi(broken, fakePort().port)).toThrow('links:onChange is not a call');
    expect(() => pageApi({ links: { onLink: taking('take') } }, fakePort().port)).toThrow(
      'links:take is not a call',
    );
  });
});

describe('what a contract asks of the main process', () => {
  it('is a handler for each call and awaited event, with unchecked arguments', () => {
    type Handlers = HandlersOf<Links, 'the window'>;
    expectTypeOf<keyof Handlers>().toEqualTypeOf<
      'open' | 'count' | 'take' | 'resize' | 'onLeaving'
    >();
    expectTypeOf<Handlers['open']>().toEqualTypeOf<
      (link: unknown, label?: unknown) => boolean | Promise<boolean>
    >();
    expectTypeOf<Handlers['resize']>().toEqualTypeOf<
      (sender: 'the window', width: unknown) => void | Promise<void>
    >();
    expectTypeOf<Handlers['onLeaving']>().toEqualTypeOf<() => void>();
  });

  it('is an event channel for each event, with what it carries', () => {
    type Channel = EventChannel<typeof contract>;
    expectTypeOf<Channel>().toEqualTypeOf<
      'links:onLink' | 'links:onChange' | 'links:onCount' | 'links:onState' | 'links:onLeaving'
    >();
    expectTypeOf<EventPayload<typeof contract, 'links:onCount'>>().toEqualTypeOf<[count: number]>();
    expectTypeOf<EventPayload<typeof contract, 'links:onChange' | 'links:onLink'>>().toEqualTypeOf<
      []
    >();
  });
});
