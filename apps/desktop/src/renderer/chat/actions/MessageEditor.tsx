// Editing one's own message in place: Enter saves, Shift+Enter adds a line, Escape
// cancels. The text is checked with the same rules as a new message (chat.md §3).

import type { Message } from '@partycast/protocol';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import { useI18n } from '../../i18n/context';
import { checkMessage } from '../composer/message-rules';
import { problemText } from '../composer/useComposer';
import { useChatModel } from '../useChat';

export function MessageEditor({ message }: { message: Message }) {
  const { t } = useI18n();
  const editor = useEditor(message);
  const errorId = useId();
  return (
    <div className="editor">
      <textarea
        ref={editor.input}
        className="editor__input"
        aria-label={t('chat.editLabel')}
        aria-invalid={editor.error !== undefined}
        aria-describedby={editor.error ? errorId : undefined}
        value={editor.text}
        onChange={(event) => editor.change(event.target.value)}
        onKeyDown={editor.keyDown}
      />
      {editor.error ? (
        <p id={errorId} className="composer__error" role="alert">
          {editor.error}
        </p>
      ) : null}
      <p className="editor__hint">
        {t('chat.editHint')}{' '}
        <button type="button" className="text-button" onClick={editor.cancel}>
          {t('chat.cancel')}
        </button>{' '}
        <button type="button" className="text-button" onClick={editor.save}>
          {t('chat.save')}
        </button>
      </p>
    </div>
  );
}

/** The text being edited, why it cannot be saved, and the keys that save or cancel. */
function useEditor(message: Message) {
  const { t } = useI18n();
  const { actions } = useChatModel();
  const [text, setText] = useState(message.content);
  const [error, setError] = useState<string>();
  const save = () => {
    const check = checkMessage(text);
    if (check.ok) {
      actions.saveEdit(message, text);
    } else {
      setError(problemText(t, check));
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      save();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      actions.stopEdit();
    }
  };
  const change = (value: string) => {
    setText(value);
    setError(undefined);
  };
  return { text, error, input: useCaretAtEnd(), save, cancel: actions.stopEdit, change, keyDown };
}

/** Focuses the field once, with the caret after the text. */
function useCaretAtEnd() {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = ref.current;
    if (field) {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }, []);
  return ref;
}
