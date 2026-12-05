import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { settle } from '../test-support/chat';
import { joinLounge } from '../test-support/lounge';
import { APPEAR_SAMPLES } from './share-health';
import { HEALTH_INTERVAL_MS } from './share-health-control';

const outbound = (fields: Record<string, unknown>) => [
  { type: 'outbound-rtp', kind: 'video', powerEfficientEncoder: true, ...fields },
];

/** In voice in `locale`, sharing a screen whose statistics say `fields`. */
async function sharing(fields: Record<string, unknown>, locale: 'en' | 'pt-BR' = 'en') {
  const chat = await joinLounge({ locale });
  const panel = within(screen.getByRole('region', { name: locale === 'en' ? 'Voice' : 'Voz' }));
  chat.room.shareReport = () => Promise.resolve(outbound(fields));
  const share = locale === 'en' ? 'Share your screen' : 'Compartilhar a tela';
  fireEvent.click(panel.getByRole('button', { name: share }));
  await settle();
  /** The readings it takes for a strain to show. */
  const held = async () => {
    for (let sample = 0; sample < APPEAR_SAMPLES; sample += 1) {
      await act(async () => chat.services.clock.advance(HEALTH_INTERVAL_MS));
    }
  };
  /** The note's live region, empty while nothing strains the share. */
  const note = () => panel.getAllByRole('status').find((s) => s.matches('.voice-panel__health'));
  return { ...chat, panel, held, note };
}

describe('the note on how a share is going', () => {
  it('says the processor encodes it, politely, beside a lower quality', async () => {
    const { held, note, panel } = await sharing({ powerEfficientEncoder: false });
    expect(note()?.textContent).toBe('');
    fireEvent.change(panel.getByLabelText('Quality'), { target: { value: 'high' } });
    await held();
    expect(note()?.textContent).toBe(
      'Your processor is encoding this share instead of your graphics card, which can slow a game down. A lower quality may help.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what else may help at the lowest quality', async () => {
    const { held, note } = await sharing({ qualityLimitationReason: 'bandwidth' });
    await held();
    expect(note()?.textContent).toBe(
      'Your connection can’t upload this share at full detail. Other uploads on your connection may be taking what it needs.',
    );
  });

  it('says so in Brazilian Portuguese', async () => {
    const { held, note } = await sharing({ qualityLimitationReason: 'cpu' }, 'pt-BR');
    await held();
    expect(note()?.textContent).toBe(
      'Seu computador está ocupado demais para enviar este compartilhamento com todos os detalhes. Fechar outros aplicativos pode ajudar.',
    );
  });
});
