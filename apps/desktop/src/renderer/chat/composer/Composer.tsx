// The message box: Enter sends, Shift+Enter starts a new line. It checks the server's
// rules first, counts down near the 4000-character limit, and tells the server the
// member is typing (the realtime client throttles that to one frame per interval).

import { useId } from 'react';

import { useI18n } from '../../i18n/context';
import { MentionList, mentionField } from '../mentions/MentionList';
import { useChatModel } from '../useChat';
import { MAX_MESSAGE_LENGTH } from './message-rules';
import { ReplyBar } from './ReplyBar';
import { useComposer } from './useComposer';

export function Composer() {
  const { t } = useI18n();
  const { channel, composer: input } = useChatModel();
  const ids = { counter: useId(), error: useId(), input: useId() };
  const composer = useComposer();
  const described = [composer.counter ? ids.counter : '', composer.error ? ids.error : '']
    .join(' ')
    .trim();
  const label = t('chat.composer', { name: channel.name });
  return (
    <form className="composer" onSubmit={composer.submit}>
      <MentionList model={composer.mentions} />
      <ReplyBar />
      <label htmlFor={ids.input} className="visually-hidden">
        {label}
      </label>
      <textarea
        ref={input}
        id={ids.input}
        className="composer__input"
        rows={1}
        placeholder={label}
        value={composer.text}
        aria-invalid={composer.error !== undefined}
        aria-describedby={described || undefined}
        {...mentionField(composer.mentions)}
        onKeyDown={composer.keyDown}
      />
      <SendButton label={t('chat.send')} disabled={composer.blank} />
      <ComposerNotes ids={ids} composer={composer} />
    </form>
  );
}

/** The countdown near the limit, and why a message cannot be sent. */
function ComposerNotes({
  ids,
  composer,
}: {
  ids: { counter: string; error: string };
  composer: ReturnType<typeof useComposer>;
}) {
  const over = composer.length > MAX_MESSAGE_LENGTH;
  return (
    <>
      {composer.counter ? (
        <p
          id={ids.counter}
          className={over ? 'composer__counter composer__counter--over' : 'composer__counter'}
        >
          {composer.counter}
        </p>
      ) : null}
      {composer.error ? (
        <p id={ids.error} className="composer__error" role="alert">
          {composer.error}
        </p>
      ) : null}
    </>
  );
}

function SendButton({ label, disabled }: { label: string; disabled: boolean }) {
  return (
    <button
      type="submit"
      className="composer__send"
      aria-label={label}
      title={label}
      disabled={disabled}
    >
      <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
        <path
          d="M2 8h11M9 4l4 4-4 4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
