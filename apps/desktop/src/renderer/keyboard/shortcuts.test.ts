import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { isMac, type KeyPress, messageKeyOf, shortcutOf } from './shortcuts';

const press = (key: string, modifiers: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: '',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers,
});

describe('app shortcuts', () => {
  it('use Cmd on macOS and Ctrl elsewhere', () => {
    expect(shortcutOf(press('k', { ctrlKey: true }), false)).toBe('switcher');
    expect(shortcutOf(press('K', { metaKey: true }), true)).toBe('switcher');
    expect(shortcutOf(press('k', { metaKey: true }), false)).toBeUndefined();
    expect(shortcutOf(press('k', { ctrlKey: true }), true)).toBeUndefined();
    expect(shortcutOf(press('/', { ctrlKey: true }), false)).toBe('sheet');
    expect(shortcutOf(press('?', { metaKey: true, shiftKey: true }), true)).toBe('sheet');
    expect(isMac('MacIntel')).toBe(true);
    expect(isMac('Win32')).toBe(false);
  });

  it('open the user settings with Ctrl+comma, or Cmd+comma on macOS', () => {
    expect(shortcutOf(press(',', { ctrlKey: true }), false)).toBe('settings');
    expect(shortcutOf(press(',', { metaKey: true }), true)).toBe('settings');
    expect(shortcutOf(press('б', { code: 'Comma', ctrlKey: true }), false)).toBe('settings');
    expect(shortcutOf(press(',', { ctrlKey: true, shiftKey: true }), false)).toBeUndefined();
    expect(shortcutOf(press(',', { ctrlKey: true }), true)).toBeUndefined();
  });

  it('show or hide the member list with Ctrl+U, or Cmd+U on macOS', () => {
    expect(shortcutOf(press('u', { ctrlKey: true }), false)).toBe('members');
    expect(shortcutOf(press('U', { metaKey: true }), true)).toBe('members');
    expect(shortcutOf(press('г', { code: 'KeyU', ctrlKey: true }), false)).toBe('members');
    expect(shortcutOf(press('u', { ctrlKey: true, shiftKey: true }), false)).toBeUndefined();
    expect(shortcutOf(press('u', { ctrlKey: true, altKey: true }), false)).toBeUndefined();
    expect(shortcutOf(press('u'), false)).toBeUndefined();
  });

  it('find the key by its place on keyboards whose letters are not Latin', () => {
    expect(shortcutOf(press('л', { code: 'KeyK', ctrlKey: true }), false)).toBe('switcher');
    expect(shortcutOf(press('.', { code: 'Slash', metaKey: true }), true)).toBe('sheet');
    expect(shortcutOf(press('л', { code: 'KeyL', ctrlKey: true }), false)).toBeUndefined();
  });

  it('leave Alt+Shift and the arrows to a text field, which selects with them', () => {
    const down = press('ArrowDown', { altKey: true, shiftKey: true });
    expect(shortcutOf(down, false, { inTextField: true })).toBeUndefined();
    expect(shortcutOf(press('k', { ctrlKey: true }), false, { inTextField: true })).toBe(
      'switcher',
    );
  });

  it('move between unread channels with Alt+Shift and the arrows', () => {
    expect(shortcutOf(press('ArrowDown', { altKey: true, shiftKey: true }), false)).toBe(
      'nextUnread',
    );
    expect(shortcutOf(press('ArrowUp', { altKey: true, shiftKey: true }), true)).toBe(
      'previousUnread',
    );
    expect(shortcutOf(press('ArrowUp', { altKey: true }), false)).toBeUndefined();
    expect(
      shortcutOf(press('ArrowUp', { altKey: true, shiftKey: true, ctrlKey: true }), false),
    ).toBeUndefined();
  });

  test.prop([fc.string({ maxLength: 3 }), fc.boolean()])(
    'need a modifier, so typing never triggers one',
    (key, mac) => {
      expect(shortcutOf(press(key), mac)).toBeUndefined();
      expect(shortcutOf(press(key, { shiftKey: true }), mac)).toBeUndefined();
    },
  );

  it('give a focused message its own keys, without modifiers', () => {
    expect(['e', 'R', 'Delete', 'Backspace', '+'].map((key) => messageKeyOf(press(key)))).toEqual([
      'edit',
      'reply',
      'delete',
      'delete',
      'react',
    ]);
    expect(messageKeyOf(press('Delete', { shiftKey: true }))).toBe('delete');
    expect(messageKeyOf(press('E', { shiftKey: true }))).toBeUndefined();
    expect(messageKeyOf(press('r', { shiftKey: true }))).toBeUndefined();
    expect(messageKeyOf(press('e', { ctrlKey: true }))).toBeUndefined();
    expect(messageKeyOf(press('x'))).toBeUndefined();
    expect(messageKeyOf(press('у', { code: 'KeyE' }))).toBe('edit');
    expect(messageKeyOf(press('к', { code: 'KeyR' }))).toBe('reply');
  });
});
