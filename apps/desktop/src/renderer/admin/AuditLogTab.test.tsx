import type { AuditEntry } from '@partycast/protocol';
import { act, fireEvent, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type Answer, connectChat, type Request, settle } from '../test-support/chat';
import { entry, MEMBERS, openSettings, settingsApi } from '../test-support/settings';

beforeEach(() => {
  vi.stubEnv('TZ', 'UTC');
});

/** The audit tab, with sixty entries unless `audit` says otherwise; `answer` goes first. */
async function auditTab(answer?: (request: Request) => Answer | Promise<Answer> | undefined) {
  const audit: AuditEntry[] = Array.from({ length: 60 }, (_, index) => entry(60 - index));
  const api = settingsApi({ invitations: [], audit });
  const chat = await connectChat({
    members: MEMBERS,
    answer: (request) => answer?.(request) ?? api(request),
  });
  const dialog = openSettings();
  fireEvent.click(within(dialog).getByRole('tab', { name: 'Audit log' }));
  await settle();
  return { ...chat, dialog };
}

describe('the audit log tab', () => {
  it('lists changes newest first, a page at a time', async () => {
    const { api, dialog } = await auditTab();
    const list = within(dialog).getByRole('list', { name: 'Recorded changes, newest first' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(50);
    expect(within(list).getAllByRole('listitem')[0]?.textContent).toBe(
      'Ana created #room-60Jan 15, 2026, 1:00 PM',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Load older entries' }));
    await settle();
    expect(api.requests.at(-1)?.query.get('before')).toBe('11');
    expect(within(list).getAllByRole('listitem')).toHaveLength(60);
    expect(within(dialog).getByText('That is everything recorded.')).toBeDefined();
  });

  it('keeps the entries when older ones fail, and waits for one page at a time', async () => {
    let release: (answer: Answer) => void = () => undefined;
    const older = (request: Request) =>
      request.query.has('before')
        ? new Promise<Answer>((resolve) => (release = resolve))
        : undefined;
    const { dialog } = await auditTab(older);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Load older entries' }));
    await settle();
    expect(within(dialog).getByRole('button', { name: 'Loading…' })).toHaveProperty(
      'disabled',
      true,
    );
    await act(async () => release({ status: 500, body: { error: 'internal', message: '' } }));
    await settle();
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(50);
    expect(within(dialog).getByRole('alert').textContent).toMatch(
      /^Older entries could not be loaded\. The server hit an unexpected error/,
    );
    expect(within(dialog).getByRole('button', { name: 'Load older entries' })).toBeDefined();
  });

  it('shows skeleton rows while the log loads', async () => {
    const { dialog } = await auditTab((request) =>
      request.path === '/audit-log' ? new Promise<Answer>(() => undefined) : undefined,
    );
    const loading = within(dialog).getByText('Loading…').closest('[role="status"]');
    expect(loading?.getAttribute('aria-busy')).toBe('true');
    expect(within(dialog).queryByRole('list')).toBeNull();
  });

  it('says when the log could not be loaded, and starts again on retry', async () => {
    let fail = true;
    const { dialog } = await auditTab((request) =>
      request.path === '/audit-log' && fail
        ? { status: 403, body: { error: 'forbidden', message: '' } }
        : undefined,
    );
    expect(within(dialog).getByRole('alert').textContent).toContain('does not allow that');
    fail = false;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(50);
  });

  it('says when nothing has been recorded, in Brazilian Portuguese', async () => {
    await connectChat({
      members: MEMBERS,
      locale: 'pt-BR',
      answer: settingsApi({ invitations: [], audit: [] }),
    });
    const dialog = openSettings('Configurações do servidor');
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Registro de auditoria' }));
    await settle();
    expect(within(dialog).getByText('Nada foi registrado ainda.')).toBeDefined();
  });
});
