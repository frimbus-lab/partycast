// The keyboard shortcuts, on Ctrl+/ (Cmd+/ on macOS): a dialog listing them by where they
// work, with the modifier key this system uses.

import { useI18n } from '../i18n/context';
import type { en } from '../i18n/en';
import { Dialog } from '../ui/Dialog';

/** The sheet's messages, none of which takes a parameter. */
type ShortcutKey = `shortcuts.${keyof (typeof en)['shortcuts']}`;

type Row = readonly [keys: readonly string[], action: ShortcutKey];

/** `Mod` stands for the system's modifier key. */
const SECTIONS: readonly (readonly [ShortcutKey, readonly Row[]])[] = [
  [
    'shortcuts.everywhere',
    [
      [['Mod', 'K'], 'shortcuts.switcher'],
      [['Alt', 'Shift', '↓'], 'shortcuts.nextUnread'],
      [['Alt', 'Shift', '↑'], 'shortcuts.previousUnread'],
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

export function ShortcutSheet({ close, mac }: { close: () => void; mac: boolean }) {
  const { t } = useI18n();
  const mod = mac ? '⌘' : 'Ctrl';
  return (
    <Dialog options={{ label: t('shortcuts.title'), close, className: 'sheet' }}>
      <h2 className="dialog__title">{t('shortcuts.title')}</h2>
      {SECTIONS.map(([title, rows]) => (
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
      ))}
      <div className="button-row dialog__buttons">
        <button type="button" className="button button--small" onClick={close} data-autofocus>
          {t('shortcuts.close')}
        </button>
      </div>
    </Dialog>
  );
}
