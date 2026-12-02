// The composer's attach button: the system's file picker, through a hidden file input.
// Picking files reads nothing yet; they upload from where they are (`uploads.ts`).

import { type ChangeEvent, useRef } from 'react';

import { useI18n } from '../../i18n/context';
import { AttachIcon } from '../../ui/attachment-icons';
import { Tooltip } from '../../ui/Tooltip';

export function AttachButton({ add }: { add: (files: readonly File[]) => void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const label = t('attachments.attach');
  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    // Picking the same file again must still fire.
    event.target.value = '';
    if (files.length > 0) {
      add(files);
    }
  };
  return (
    <>
      <Tooltip content={label}>
        <button
          type="button"
          className="composer__attach"
          aria-label={label}
          onClick={() => input.current?.click()}
        >
          <AttachIcon size="lg" />
        </button>
      </Tooltip>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={picked}
        data-testid="attach-input"
      />
    </>
  );
}
