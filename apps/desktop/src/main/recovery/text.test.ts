import { describe, expect, it } from 'vitest';

import { recoveryText } from './text';

const question = {
  name: 'Os Amigos',
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv',
};

describe('recoveryText', () => {
  it('names the community, the server and its fingerprint, and what happens', () => {
    const text = recoveryText('en', question);
    expect(text.message).toBe('Recover your membership of Os Amigos?');
    expect(text.detail).toContain(question.origin);
    expect(text.detail).toContain(question.fingerprint);
    expect(text.detail).toContain('signed out');
    expect(text.buttons).toEqual(['Recover', 'Cancel']);
  });

  it('speaks Brazilian Portuguese', () => {
    const text = recoveryText('pt-BR', question);
    expect(text.message).toBe('Recuperar sua participação em Os Amigos?');
    expect(text.buttons).toEqual(['Recuperar', 'Cancelar']);
  });
});
