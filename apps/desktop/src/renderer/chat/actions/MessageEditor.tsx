// Editing one's own message in place: Enter saves, Shift+Enter adds a line, Escape
// cancels. The text is checked with the same rules as a new message (chat.md §3).

import type { Message } from '@partycast/protocol';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import { useI18n } from '../../i18n/context';
import { checkMessage } from '../composer/message-rules';
import { problemText } from '../composer/useComposer';
import { MentionList, mentionField } from '../mentions/MentionList';
import { fromWire, toWire } from '../mentions/mention-text';
import { type MentionValue, useMentions } from '../mentions/useMentions';
import { useChatModel } from '../useChat';

export function MessageEditor({ message }: { message: Message }) {
  const { t } = useI18n();
  const editor = useEditor(message);
  const errorId = useId();
  return (
    <div className="editor">
      <MentionList model={editor.mentions} />
      <textarea
        ref={editor.input}
        className="editor__input"
        aria-label={t('chat.editLabel')}
        aria-invalid={editor.error !== undefined}
        aria-describedby={editor.error ? errorId : undefined}
        value={editor.text}
        {...mentionField(editor.mentions)}
        onKeyDown={editor.keyDown}
      />
      {editor.error ? (
        <p id={errorId} className="composer__error" role="alert">
          {editor.error}
        </p>
      ) : null}
      <EditorHint on={editor} />
    </div>
  );
}

/** How to save or cancel, by key, and the same as buttons for the pointer. */
function EditorHint({ on }: { on: { save(): void; cancel(): void } }) {
  const { t } = useI18n();
  return (
    <p className="editor__hint">
      {t('chat.editHint')}{' '}
      <button type="button" className="text-button" onClick={on.cancel}>
        {t('chat.cancel')}
      </button>{' '}
      <button type="button" className="text-button" onClick={on.save}>
        {t('chat.save')}
      </button>
    </p>
  );
}

/** The text being edited, why it cannot be saved, and the keys that save or cancel. */
function useEditor(message: Message) {
  const { t } = useI18n();
  const { actions, state } = useChatModel();
  const [value, setValue] = useState<MentionValue>(() =>
    fromWire(message.content, message.mentions, (id) => state.members.get(id)?.nickname),
  );
  const [error, setError] = useState<string>();
  const input = useCaretAtEnd();
  const change = (next: MentionValue) => {
    setValue(next);
    setError(undefined);
  };
  const mentions = useMentions({ value, change, field: input });
  const save = () => {
    const content = toWire(value.text, value.mentions);
    const check = checkMessage(content);
    if (check.ok) {
      actions.saveEdit(message, content);
    } else {
      setError(problemText(t, check));
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentions.keyDown(event)) {
      event.preventDefault();
      event.stopPropagation();
    } else {
      editorKey(event, { save, cancel: actions.stopEdit });
    }
  };
  return { text: value.text, error, input, save, cancel: actions.stopEdit, keyDown, mentions };
}

/** Enter saves and Escape cancels; Shift+Enter is a new line. */
function editorKey(event: KeyboardEvent, on: { save(): void; cancel(): void }): void {
  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
    event.preventDefault();
    on.save();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    on.cancel();
  }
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
