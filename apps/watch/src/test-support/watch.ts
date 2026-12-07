// A Watch over fakes of its token endpoint and stream, for the controller's tests.

import { vi } from 'vitest';

import type { State } from '../state';
import type { ConnectStream } from '../stream';
import { Watch } from '../watch';
import { FakeApi, FakeStream, grant, target } from './fakes';

export const CODE = 'mfrggzdfmztwq2lknnwg23tpob';

/** A page for a link with `code`, or without one for `null`. */
export function setup(code: string | null = CODE, stream?: () => Promise<ConnectStream>) {
  const api = new FakeApi();
  const fake = new FakeStream();
  const rendered: State[] = [];
  const targets = vi.fn(target);
  const watch = new Watch({
    code: code ?? undefined,
    api,
    stream: stream ?? (() => Promise.resolve(fake.connect)),
    target: targets,
    render: (state) => rendered.push(state),
  });
  return { api, stream: fake, rendered, targets, watch };
}

export type Setup = ReturnType<typeof setup>;

/** Lets every settled promise run on, as the browser would between events. */
export const settle = () => vi.advanceTimersByTimeAsync(0);

/** Submits a name, answers the token request and lets the guest into the room. */
export async function watching(page: Setup = setup(), value = grant()) {
  page.watch.submit('Ana');
  await settle();
  page.api.grant(value);
  await settle();
  const session = page.stream.latest().join();
  await settle();
  return { ...page, session, grant: value };
}

export const show = (value: ReturnType<typeof grant>) => ({
  nickname: value.nickname,
  serverName: value.serverName,
});
