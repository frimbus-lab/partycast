// The keyboard shortcuts, on Ctrl+/ (Cmd+/ on macOS): a dialog listing them.

import { useI18n } from '../i18n/context';
import { Dialog } from '../ui/Dialog';
import { ShortcutList } from './ShortcutList';

export function ShortcutSheet({ close, mac }: { close: () => void; mac: boolean }) {
  const { t } = useI18n();
  return (
    <Dialog options={{ label: t('shortcuts.title'), close, className: 'sheet' }}>
      <h2 className="dialog__title">{t('shortcuts.title')}</h2>
      <ShortcutList mac={mac} />
      <div className="button-row dialog__buttons">
        <button type="button" className="button button--small" onClick={close} data-autofocus>
          {t('shortcuts.close')}
        </button>
      </div>
    </Dialog>
  );
}
