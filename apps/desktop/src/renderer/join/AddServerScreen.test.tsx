import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LINK, renderWith } from '../test-support/render';
import { AddServerScreen } from './AddServerScreen';

function show(firstRun: boolean, locale: 'en' | 'pt-BR' = 'en') {
  const options = {
    firstRun,
    submit: vi.fn(),
    byAddress: vi.fn(),
    linkDevice: vi.fn(),
    recovered: vi.fn(),
    back: vi.fn(),
  };
  const { services } = renderWith(<AddServerScreen options={options} />, locale);
  return { ...options, bridge: services.bridge };
}

describe('AddServerScreen', () => {
  it('welcomes a first-time user and takes a pasted link', () => {
    const options = show(true);
    expect(screen.getByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    const input = screen.getByLabelText('Invitation link');
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: `  ${LINK}\n` } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(options.submit).toHaveBeenCalledExactlyOnceWith(LINK);
  });

  it('asks for a link before continuing', () => {
    const options = show(false);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert').textContent).toBe('Paste an invitation link first.');
    expect(screen.getByLabelText('Invitation link').getAttribute('aria-invalid')).toBe('true');
    expect(options.submit).not.toHaveBeenCalled();
  });

  it('speaks Brazilian Portuguese and offers a way back once a server is joined', () => {
    const options = show(false, 'pt-BR');
    expect(screen.getByRole('heading', { name: 'Adicionar um servidor' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByRole('alert').textContent).toBe('Cole um link de convite primeiro.');
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(options.back).toHaveBeenCalled();
  });

  it('offers joining with a server’s address to people without an invitation', () => {
    const options = show(true);
    expect(screen.getByText(/No invitation\? If a community shares a password/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Join with the server’s address' }));
    expect(options.byAddress).toHaveBeenCalled();
    expect(options.submit).not.toHaveBeenCalled();
  });

  it('offers linking to an existing device and the recovery phrase at first run only', () => {
    const options = show(true);
    fireEvent.click(screen.getByRole('button', { name: 'Link to an existing device' }));
    expect(options.linkDevice).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Recover with my recovery phrase' })).toBeDefined();
  });

  it('leaves the other ways out once a server is joined', () => {
    show(false);
    expect(screen.queryByRole('button', { name: 'Link to an existing device' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Recover with my recovery phrase' })).toBeNull();
  });

  it('opens the app once the recovery phrase recovered the memberships', async () => {
    const options = show(true);
    options.bridge.recoveryPhrase.recover.mockResolvedValue('done');
    fireEvent.click(screen.getByRole('button', { name: 'Recover with my recovery phrase' }));
    act(() => options.bridge.progressPhrase({ flow: 'recover', stage: 'open' }));
    expect(screen.getByRole('status').textContent).toBe('The recovery phrase window is open.');
    await waitFor(() => expect(options.recovered).toHaveBeenCalled());
  });

  it('says when no recovery happened', async () => {
    const options = show(true);
    fireEvent.click(screen.getByRole('button', { name: 'Recover with my recovery phrase' }));
    expect((await screen.findByRole('status')).textContent).toBe('Nothing was changed.');
    expect(options.recovered).not.toHaveBeenCalled();
  });
});
