// The reaction picker: a compact grid of emoji (arrow keys move through it, a row at a
// time up and down) and a field for any other emoji, typed or pasted. Choosing one
// toggles it, like its button under the message, and closes the picker.

import type { Message } from '@partycast/protocol';
import { type FormEvent, useId, useRef, useState } from 'react';

import { useI18n } from '../../i18n/context';
import { Button } from '../../ui/buttons';
import { Dialog, DialogTitle } from '../../ui/Dialog';
import { Field } from '../../ui/fields';
import { moveFocus } from '../../ui/roving';
import { useKeyDown } from '../../ui/useKeyDown';
import { useChatModel } from '../useChat';
import { overLimit, singleEmoji } from './emoji';
import { PICKER_COLUMNS, PICKER_EMOJI } from './emoji-set';

export function ReactionPicker() {
  const { t } = useI18n();
  const { actions } = useChatModel();
  const message = actions.picking;
  if (!message) {
    return null;
  }
  const choose = (emoji: string) => {
    actions.closePicker();
    actions.toggleReaction(message, emoji);
  };
  const options = {
    label: t('chat.pickerTitle'),
    close: actions.closePicker,
    className: 'picker',
    bare: true,
  };
  return (
    <Dialog options={options}>
      <DialogTitle>{t('chat.pickerTitle')}</DialogTitle>
      <EmojiGrid message={message} choose={choose} />
      <OtherEmoji message={message} choose={choose} />
    </Dialog>
  );
}

interface ChoiceProps {
  readonly message: Message;
  readonly choose: (emoji: string) => void;
}

function EmojiGrid({ message, choose }: ChoiceProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLFieldSetElement>(null);
  useKeyDown(ref, (event) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    if (moveFocus(event.key, buttons, { orientation: 'grid', columns: PICKER_COLUMNS })) {
      event.preventDefault();
    }
  });
  return (
    <fieldset ref={ref} className="picker__grid">
      <legend className="visually-hidden">{t('chat.pickerEmoji')}</legend>
      {PICKER_EMOJI.map((emoji, index) => (
        <EmojiButton key={emoji} emoji={emoji} first={index === 0} pick={{ message, choose }} />
      ))}
    </fieldset>
  );
}

/**
 * One emoji of the grid. One a full message cannot take is marked `aria-disabled`, not
 * `disabled`: a disabled button cannot take focus, which could trap the keyboard.
 */
function EmojiButton({ emoji, first, pick }: { emoji: string; first: boolean; pick: ChoiceProps }) {
  const full = overLimit(pick.message, emoji);
  return (
    <button
      type="button"
      className="picker__emoji"
      tabIndex={first ? 0 : -1}
      data-autofocus={first ? true : undefined}
      aria-disabled={full || undefined}
      onClick={() => {
        if (!full) {
          pick.choose(emoji);
        }
      }}
    >
      {emoji}
    </button>
  );
}

/** Any one emoji, typed or pasted, checked before it is sent. */
function OtherEmoji({ message, choose }: ChoiceProps) {
  const { t } = useI18n();
  const entry = useOtherEmoji({ message, choose });
  const id = useId();
  return (
    <form className="picker__other" onSubmit={entry.submit}>
      <Field id={id} label={t('chat.pickerOther')} error={entry.error}>
        {(describedBy) => (
          <>
            <input
              id={id}
              className="text-input picker__input"
              value={entry.text}
              aria-invalid={entry.error !== undefined}
              aria-describedby={describedBy}
              onChange={(event) => entry.change(event.target.value)}
            />
            <Button type="submit" small>
              {t('chat.pickerAdd')}
            </Button>
          </>
        )}
      </Field>
    </form>
  );
}

/** The typed text, and why it cannot be a reaction. */
function useOtherEmoji({ message, choose }: ChoiceProps) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const emoji = singleEmoji(text);
    if (!emoji) {
      setError(t('chat.pickerInvalid'));
    } else if (overLimit(message, emoji)) {
      setError(t('chat.pickerFull'));
    } else {
      choose(emoji);
    }
  };
  const change = (value: string) => {
    setText(value);
    setError(undefined);
  };
  return { text, error, submit, change };
}
