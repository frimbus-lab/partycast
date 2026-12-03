// A button of the secure window that answers the view with one reply.

import type { PhraseReply } from '../../shared/phrase-window';

export type Reply = (answer: PhraseReply) => void;

export interface ReplyButtonProps {
  readonly label: string;
  readonly answer: PhraseReply;
  readonly reply: Reply;
  readonly kind?: 'primary' | 'quiet';
}

export function ReplyButton({ label, answer, reply, kind }: ReplyButtonProps) {
  return (
    <button
      type="button"
      className={kind ? `button button--${kind}` : 'button'}
      onClick={() => reply(answer)}
    >
      {label}
    </button>
  );
}

/** "Cancel", which closes the window and changes nothing. */
export function CancelButton({ label, reply }: { label: string; reply: Reply }) {
  return <ReplyButton label={label} answer={{ action: 'cancel' }} reply={reply} kind="quiet" />;
}
