// The keyboard shortcuts, listed by where they work, with the modifier key this system
// uses: in the shortcut sheet (Ctrl+/) and, read-only, in Settings > Keybinds.

import { useI18n } from '../i18n/context';
import type { en } from '../i18n/en';

/** The list's messages, none of which takes a parameter. */
type ShortcutKey = `shortcuts.${keyof (typeof en)['shortcuts']}`;

type Row = readonly [keys: readonly string[], action: ShortcutKey];

/** `Mod` stands for the system's modifier key. */
export const SHORTCUT_SECTIONS: readonly (readonly [ShortcutKey, readonly Row[]])[] = [
  [
    'shortcuts.everywhere',
    [
      [['Mod', 'K'], 'shortcuts.switcher'],
      [['Alt', 'Shift', '↓'], 'shortcuts.nextUnread'],
      [['Alt', 'Shift', '↑'], 'shortcuts.previousUnread'],
      [['Mod', 'U'], 'shortcuts.members'],
      [['Mod', ','], 'shortcuts.settings'],
      [['Mod', '/'], 'shortcuts.sheet'],
    ],
  ],
  [
    'shortcuts.inChannel',
    [
      [['Esc'], 'shortcuts.markRead'],
      [['↑'], 'shortcuts.editLast'],
      [['@'], 'shortcuts.mention'],
      [['Shift', 'Enter'], 'shortcuts.newLine'],
    ],
  ],
  [
    'shortcuts.onMessage',
    [
      [['↑', '↓'], 'shortcuts.move'],
      [['E'], 'shortcuts.edit'],
      [['R'], 'shortcuts.reply'],
      [['+'], 'shortcuts.react'],
      [['Delete'], 'shortcuts.delete'],
      [['Shift', 'F10'], 'shortcuts.menu'],
    ],
  ],
];

export function ShortcutList({ mac }: { mac: boolean }) {
  const { t } = useI18n();
  const mod = mac ? '⌘' : 'Ctrl';
  return SHORTCUT_SECTIONS.map(([title, rows]) => (
    <section key={title} className="sheet__section">
      <h3 className="section-title">{t(title)}</h3>
      <dl className="sheet__list">
        {rows.map(([keys, action]) => (
          <div key={action} className="sheet__row">
            <dt>{t(action)}</dt>
            <dd>
              {keys.map((key) => (
                <kbd key={key}>{key === 'Mod' ? mod : key}</kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  ));
}
