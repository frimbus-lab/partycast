import { describe, expect, it } from 'vitest';

import { stepUpText } from './step-up-text';

const servers = ['Os Amigos', 'Games'];

describe('stepUpText', () => {
  it('names the action, the device and the servers, with Cancel second', () => {
    const text = stepUpText('en', {
      action: 'revokeDevice',
      device: 'Laptop',
      current: false,
      servers,
    });
    expect(text.message).toBe('Sign out “Laptop”?');
    expect(text.detail).toContain('Device: “Laptop”');
    expect(text.detail).toContain('Servers: Os Amigos, Games');
    expect(text.buttons).toEqual(['Sign out', 'Cancel']);
  });

  it('says "this device" when signing out the one in use, and names an unnamed one', () => {
    expect(
      stepUpText('en', { action: 'revokeDevice', device: null, current: true, servers }).message,
    ).toBe('Sign out this device?');
    expect(
      stepUpText('en', { action: 'revokeDevice', device: null, current: false, servers }).message,
    ).toBe('Sign out an unnamed device?');
  });

  it('asks before a rename, in Brazilian Portuguese too', () => {
    const question = {
      action: 'renameDevice',
      device: null,
      current: true,
      servers,
      label: 'Mesa',
    } as const;
    expect(stepUpText('en', question).message).toBe('Rename this device to “Mesa”?');
    const pt = stepUpText('pt-BR', question);
    expect(pt.message).toBe('Renomear este dispositivo para “Mesa”?');
    expect(pt.detail).toContain('Servidores: Os Amigos, Games');
    expect(pt.buttons).toEqual(['Renomear', 'Cancelar']);
    const signOut = stepUpText('pt-BR', { ...question, action: 'revokeDevice' });
    expect(signOut.message).toBe('Desconectar este dispositivo?');
  });

  it('asks to add the other devices to a server just joined, naming each', () => {
    const question = { action: 'shareServer', server: 'Games', devices: ['Laptop', null] } as const;
    const text = stepUpText('en', question);
    expect(text.message).toBe('Add your other devices to “Games” too?');
    expect(text.detail).toContain('Devices: “Laptop”, an unnamed device');
    expect(text.buttons).toEqual(['Share', 'Not now']);
    expect(stepUpText('pt-BR', question).buttons).toEqual(['Compartilhar', 'Agora não']);
  });
});
