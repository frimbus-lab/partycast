import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { DesktopApi, IdentityStatus } from '../shared/api';
import { App } from './App';

const unused = () => Promise.reject(new Error('not used'));

/** A test double of the preload bridge, the renderer's only way to the main process. */
function stubBridge(status: () => Promise<IdentityStatus>): void {
  const api: DesktopApi = {
    app: { setLocale: () => Promise.resolve() },
    identity: { status, memberPublicKey: unused },
    servers: {
      list: unused,
      inspect: unused,
      join: unused,
      signIn: unused,
      forget: unused,
      takeInvitation: unused,
      onInvitation: () => () => undefined,
    },
  };
  vi.stubGlobal('partycast', api);
}

describe('App identity notice', () => {
  it('says nothing while the identity loads', () => {
    stubBridge(() => new Promise(() => {}));
    render(<App />);
    expect(screen.getByRole('heading', { name: 'PartyCast' })).toBeDefined();
    expect(screen.queryByText(/identity/)).toBeNull();
  });

  it('warns when no system keyring protects the seed', async () => {
    stubBridge(() => Promise.resolve({ protection: 'none' }));
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/stored unencrypted/);
  });

  it('confirms keyring protection without an alert', async () => {
    stubBridge(() => Promise.resolve({ protection: 'os' }));
    render(<App />);
    expect(await screen.findByText(/protected by the system keyring/)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reports an identity that could not be loaded', async () => {
    stubBridge(() => Promise.reject(new Error('keyring locked')));
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Your device identity could not be loaded.',
    );
  });
});
