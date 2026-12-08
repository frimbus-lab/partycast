// The keyboard shortcuts, on Ctrl+/ (Cmd+/ on macOS): a dialog listing them.

import { useI18n } from '../i18n/context';
import { Button } from '../ui/buttons';
import { Dialog, DialogButtons, DialogTitle } from '../ui/Dialog';
import { ShortcutList } from './ShortcutList';

export function ShortcutSheet({ close, mac }: { close: () => void; mac: boolean }) {
  const { t } = useI18n();
  return (
    <Dialog options={{ label: t('shortcuts.title'), close, className: 'sheet' }}>
      <DialogTitle>{t('shortcuts.title')}</DialogTitle>
      <ShortcutList mac={mac} />
      <DialogButtons>
        <Button small onClick={close} data-autofocus>
          {t('shortcuts.close')}
        </Button>
      </DialogButtons>
    </Dialog>
  );
}
