import { describe, expect, it } from 'vitest';

import type { RestClient, RestResult } from '../connection/rest';
import { fetchServerAccess, passwordProblem, passwordRole } from './access-api';

const ok = <T>(value: T): RestResult<T> => ({ ok: true, value });
const restAnswering = (result: RestResult<unknown>) =>
  ({ get: () => Promise.resolve(result) }) as unknown as RestClient;

describe('the server’s access (joining.md §4)', () => {
  it('reads whether a password is set, its role and when it changed', async () => {
    const password = { set: true, role: 'member', changedAt: 1_700_000_000 };
    expect(await fetchServerAccess(restAnswering(ok({ password })))).toEqual(ok({ password }));
    const never = { set: false, role: 'newMember', changedAt: null };
    expect(await fetchServerAccess(restAnswering(ok({ password: never })))).toEqual(
      ok({ password: { set: false, role: 'newMember' } }),
    );
  });

  it.each([
    ['nothing', null],
    ['no password part', {}],
    ['a set that is no boolean', { password: { set: 'yes', role: 'member' } }],
    ['a role that is no text', { password: { set: true, role: 3 } }],
    ['a time that is no number', { password: { set: true, role: 'member', changedAt: 'now' } }],
  ])('reads %s as an unexpected answer', async (_case, answer) => {
    expect(await fetchServerAccess(restAnswering(ok(answer)))).toEqual({
      ok: false,
      reason: 'unexpected',
    });
  });

  it('passes a refusal on', async () => {
    const refused: RestResult<never> = { ok: false, reason: 'forbidden' };
    expect(await fetchServerAccess(restAnswering(refused))).toEqual(refused);
  });

  it('reads a role a newer server adds as new member, and checks the length rule', () => {
    expect([passwordRole('member'), passwordRole('guest')]).toEqual(['member', 'newMember']);
    expect(passwordProblem('1234567')).toBe('tooShort');
    expect(passwordProblem('x'.repeat(129))).toBe('tooLong');
    expect(passwordProblem('correct horse')).toBeUndefined();
  });
});
