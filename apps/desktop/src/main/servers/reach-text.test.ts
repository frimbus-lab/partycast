import { describe, expect, it } from 'vitest';

import { reachText } from './confirmation-text';

const details = {
  name: 'Os Amigos',
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv',
  given: false,
  repin: false,
};

describe('reachText', () => {
  it('names the community, its origin and fingerprint, and what trusting it means', () => {
    const text = reachText('en', details);
    expect(text.message).toBe('Trust Os Amigos?');
    expect(text.detail).toContain('Server: https://amigos.example.com');
    expect(text.detail).toContain('Fingerprint: pc1-kzdvvj2umnduyauf35o36k6kw462mujv');
    expect(text.detail).toContain('remember this server’s identity from now on');
    expect(text.detail).toContain(
      'If an admin gave you a fingerprint, it must be exactly this one',
    );
    expect(text.buttons).toEqual(['Trust and continue', 'Cancel']);
  });

  it('says a given fingerprint matched, warns about a re-pin, and speaks Portuguese', () => {
    const given = reachText('en', { ...details, given: true, repin: true });
    expect(given.detail).toContain('presented the fingerprint you entered');
    expect(given.detail).toContain('You recently forgot another fingerprint');
    const pt = reachText('pt-BR', details);
    expect(pt.message).toBe('Confiar em Os Amigos?');
    expect(pt.detail).toContain('Impressão digital: pc1-kzdvvj2umnduyauf35o36k6kw462mujv');
    expect(pt.detail).toContain('precisa ser exatamente esta');
    expect(pt.buttons).toEqual(['Confiar e continuar', 'Cancelar']);
  });
});
