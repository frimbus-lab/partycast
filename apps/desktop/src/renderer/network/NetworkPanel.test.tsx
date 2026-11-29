import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ServicesContext } from '../app/services';
import { GRACE_MS } from '../connection/notice';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { ServerRail } from '../shell/ServerRail';
import { connectChat, settle } from '../test-support/chat';
import type { FakeSocket } from '../test-support/sockets';

/** Answers the latest ping after `ms`. */
async function pong(socket: FakeSocket, advance: (ms: number) => void, ms: number) {
  const ping = socket.sent.findLast((frame) => frame.type === 'ping');
  await act(async () => {
    advance(ms);
    if (ping?.type === 'ping') {
      socket.receive({ type: 'pong', nonce: ping.nonce });
    }
  });
}

describe('the network panel', () => {
  it('opens from the status line with latency, the link and the server, and closes on Escape', async () => {
    const { socket, services } = await connectChat();
    const opener = screen.getByRole('button', { name: 'Connected Connection details' });
    opener.focus();
    fireEvent.click(opener);
    await settle();
    const dialog = screen.getByRole('dialog', { name: 'Connection to Os Amigos' });
    // Open, it pings as soon as a second has passed since the last ping, then often.
    await act(async () => services.clock.advance(1_000));
    await pong(socket, (ms) => services.clock.advance(ms), 30);
    await act(async () => services.clock.advance(970));
    const text = dialog.textContent ?? '';
    expect(text).toContain('Connected for 2 seconds');
    expect(text).toContain('Now30 msAverage30 msJitter—');
    expect(text).toContain('Reconnections0');
    expect(text).toContain('TransportWebSocket over TLS');
    expect(text).toContain('Protocolv1 (server: v1–v1)');
    expect(text).toContain('Server version1.2.3');
    expect(text).toContain('Fingerprintpc1-x');
    expect(screen.getByRole('img', { name: 'Round trips over the last minute' })).toBeDefined();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('speaks Brazilian Portuguese', async () => {
    await connectChat({ locale: 'pt-BR' });
    fireEvent.click(screen.getByRole('button', { name: 'Conectado Detalhes da conexão' }));
    await settle();
    const dialog = screen.getByRole('dialog', { name: 'Conexão com Os Amigos' });
    expect(dialog.textContent).toContain('Nenhuma ida e volta medida ainda.');
    expect(dialog.textContent).toContain('TransporteWebSocket com TLS');
    expect(dialog.textContent).toContain('Versão do servidor1.2.3');
  });
});

describe('the server rail', () => {
  it('dims a server that has been down past the grace period, with a tooltip', async () => {
    const { socket, services, connection } = await connectChat();
    const rail = render(
      <ServicesContext value={services}>
        <I18nContext value={createTranslator('en')}>
          <ServerRail
            servers={[connection.server]}
            selected={undefined}
            on={{ open: () => undefined, add: () => undefined }}
          />
        </I18nContext>
      </ServicesContext>,
    );
    const token = () => rail.container.querySelector('.rail__token') as HTMLElement;
    act(() => token().focus());
    expect(screen.getByRole('tooltip').textContent).toBe('Os Amigos');
    await act(async () => socket.closeWith(1006));
    expect(token().className).toBe('rail__token');
    await act(async () => services.clock.advance(GRACE_MS));
    expect(token().className).toBe('rail__token rail__token--down');
    expect(token().getAttribute('aria-label')).toBe('Os Amigos, not connected');
    expect(screen.getByRole('tooltip').textContent).toBe('Os Amigos, not connected');
  });
});
