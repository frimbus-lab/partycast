// Who else is typing in the channel, from the store's typing state, which expires each
// indicator on its own timer. Screen readers hear it through `ChatAnnouncer`.

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { typingIn } from '../store/server-state';
import { authorName } from './names';
import { typingText } from './typing';
import { useChatModel } from './useChat';

export function TypingIndicator() {
  return <p className="typing">{useTypingText()}</p>;
}

/** The typing line's text: who else is typing in the channel now, or nothing. */
export function useTypingText(): string {
  const { t, locale } = useI18n();
  const { clock } = useServices();
  const { state, channel } = useChatModel();
  const names = typingIn(state, channel.id, clock.now())
    .filter((memberId) => memberId !== state.me?.id)
    .map((memberId) => authorName(t, state, memberId));
  return typingText(t, locale, names);
}
