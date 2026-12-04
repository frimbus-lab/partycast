// The buttons of a question before something that cannot be undone: Cancel, which has
// focus first, and the action, in danger colours and disabled while it is sent.

import { useI18n } from '../i18n/context';

export interface ConfirmButtonsProps {
  readonly pending: boolean;
  /** The action's button, and the same button while the request is in flight. */
  readonly words: { readonly act: string; readonly acting: string };
  readonly on: { cancel(): void; confirm(): void };
}

export function ConfirmButtons({ pending, words, on }: ConfirmButtonsProps) {
  const { t } = useI18n();
  return (
    <div className="button-row dialog__buttons">
      <button type="button" className="button button--quiet" data-autofocus onClick={on.cancel}>
        {t('admin.cancel')}
      </button>
      <button
        type="button"
        className="button button--danger"
        disabled={pending}
        onClick={on.confirm}
      >
        {pending ? words.acting : words.act}
      </button>
    </div>
  );
}
