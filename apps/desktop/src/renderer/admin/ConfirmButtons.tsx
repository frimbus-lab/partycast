// The buttons of a question before something that cannot be undone: Cancel, which has
// focus first, and the action, in danger colours and disabled while it is sent.

import { useI18n } from '../i18n/context';
import { Button } from '../ui/buttons';
import { DialogButtons } from '../ui/Dialog';

export interface ConfirmButtonsProps {
  readonly pending: boolean;
  /** The action's button, and the same button while the request is in flight. */
  readonly words: { readonly act: string; readonly acting: string };
  readonly on: { cancel(): void; confirm(): void };
}

export function ConfirmButtons({ pending, words, on }: ConfirmButtonsProps) {
  const { t } = useI18n();
  return (
    <DialogButtons>
      <Button variant="quiet" data-autofocus onClick={on.cancel}>
        {t('admin.cancel')}
      </Button>
      <Button variant="danger" disabled={pending} onClick={on.confirm}>
        {pending ? words.acting : words.act}
      </Button>
    </DialogButtons>
  );
}
