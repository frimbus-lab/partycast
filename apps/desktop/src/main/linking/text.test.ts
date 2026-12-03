import { describe, expect, it } from 'vitest';

import { stepUpText } from '../devices/step-up-text';
import { comparisonText, joinRelayText } from './text';

describe('the comparison dialog', () => {
  it('shows the digits, the relay and what confirming does, matching first', () => {
    const host = comparisonText('en', { role: 'host', digits: '048 213', relay: 'Os Amigos' });
    expect(host.message).toBe('Does the new device show 048 213?');
    expect(host.detail).toContain('Through: Os Amigos');
    expect(host.detail).toContain('share your servers');
    expect(host.buttons).toEqual(['They match', 'They differ']);
    const guest = comparisonText('pt-BR', { role: 'guest', digits: '048 213', relay: 'X' });
    expect(guest.message).toBe('Seu outro dispositivo mostra 048 213?');
    expect(guest.buttons).toEqual(['São iguais', 'São diferentes']);
  });
});

describe('the question before connecting to a relay', () => {
  it('names the server, its address and fingerprint', () => {
    const question = { name: 'Os Amigos', origin: 'https://a.example', fingerprint: 'pc1-x' };
    const text = joinRelayText('en', question);
    expect(text.message).toBe('Link this computer through Os Amigos?');
    expect(text.detail).toContain('Server: https://a.example');
    expect(text.detail).toContain('Fingerprint: pc1-x');
    expect(text.buttons).toEqual(['Continue', 'Cancel']);
    expect(joinRelayText('pt-BR', question).buttons).toEqual(['Continuar', 'Cancelar']);
  });
});

describe('the step-up dialog for linking', () => {
  it('names the new device and the servers it will join', () => {
    const servers = ['Os Amigos', 'Games'];
    const text = stepUpText('en', { action: 'deviceInvitation', device: 'Laptop', servers });
    expect(text.message).toBe('Share your servers with “Laptop”?');
    expect(text.detail).toContain('Servers: Os Amigos, Games');
    expect(text.buttons).toEqual(['Share', 'Cancel']);
    const unnamed = stepUpText('pt-BR', { action: 'deviceInvitation', device: null, servers });
    expect(unnamed.message).toBe('Compartilhar seus servidores com o novo dispositivo?');
    expect(unnamed.detail).toContain('Dispositivo: um dispositivo sem nome');
  });
});
