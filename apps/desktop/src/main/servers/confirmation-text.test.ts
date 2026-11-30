import { describe, expect, it } from 'vitest';

import { forgetText, joinText, leaveText, linkText } from './confirmation-text';

const join = {
  name: 'Os Amigos',
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-new',
  repin: false,
};
const server = {
  name: 'Os Amigos',
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-old',
  addedAt: 0,
};

describe('joinText', () => {
  it('names the community, the server and its fingerprint', () => {
    const text = joinText('en', join);
    expect(text.message).toBe('Join Os Amigos?');
    expect(text.detail).toContain('Server: https://amigos.example.com\nFingerprint: pc1-new');
    expect(text.detail).not.toContain('recently forgot');
    expect(text.buttons).toEqual(['Join', 'Cancel']);
  });

  it('warns about a new key for an address the user just forgot', () => {
    expect(joinText('en', { ...join, repin: true }).detail).toContain(
      'You recently forgot another fingerprint',
    );
  });

  it('speaks Brazilian Portuguese', () => {
    const text = joinText('pt-BR', { ...join, repin: true });
    expect(text.message).toBe('Entrar em Os Amigos?');
    expect(text.detail).toContain('Impressão digital: pc1-new');
    expect(text.detail).toContain('Você esqueceu há pouco');
    expect(text.buttons).toEqual(['Entrar', 'Cancelar']);
  });
});

describe('forgetText', () => {
  it('names the pinned fingerprint, and the new one with its risk when the server presented one', () => {
    const plain = forgetText('en', { server, presented: null });
    expect(plain.message).toBe('Forget Os Amigos?');
    expect(plain.detail).toContain('Fingerprint: pc1-old');
    expect(plain.detail).not.toContain('now presents');
    const changed = forgetText('en', { server, presented: 'pc1-new' });
    expect(changed.detail).toContain('The server now presents: pc1-new');
    expect(changed.detail).toMatch(/only if the host confirms they reinstalled the server/);
    expect(changed.buttons).toEqual(['Forget', 'Cancel']);
  });

  it('speaks Brazilian Portuguese', () => {
    const text = forgetText('pt-BR', { server, presented: 'pc1-new' });
    expect(text.message).toBe('Esquecer Os Amigos?');
    expect(text.detail).toContain('O servidor agora apresenta: pc1-new');
    expect(text.buttons).toEqual(['Esquecer', 'Cancelar']);
  });
});

describe('linkText', () => {
  it('names the host in Punycode and the full address, in both languages', () => {
    const url = new URL('https://exämple.com/a?b');
    const text = linkText('en', url);
    expect(text.message).toBe('Open this link?');
    expect(text.detail).toContain(
      'Site: xn--exmple-cua.com\nAddress: https://xn--exmple-cua.com/a?b',
    );
    expect(text.buttons).toEqual(['Open', 'Cancel']);
    const pt = linkText('pt-BR', url);
    expect(pt.message).toBe('Abrir este link?');
    expect(pt.detail).toContain('Endereço: https://xn--exmple-cua.com/a?b');
    expect(pt.buttons).toEqual(['Abrir', 'Cancelar']);
  });
});

describe('leaveText', () => {
  it('names the server and says a new invitation is needed to come back', () => {
    const server = {
      origin: 'https://amigos.example.com',
      fingerprint: 'pc1-x',
      name: 'Os Amigos',
      addedAt: 0,
    };
    const en = leaveText('en', { server });
    expect(en.message).toBe('Leave Os Amigos?');
    expect(en.detail).toContain('https://amigos.example.com');
    expect(en.detail).toContain('new invitation');
    expect(en.buttons).toEqual(['Leave server', 'Cancel']);
    expect(leaveText('pt-BR', { server }).message).toBe('Sair de Os Amigos?');
  });
});
