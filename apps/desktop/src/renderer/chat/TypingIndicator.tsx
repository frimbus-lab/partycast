// Who else is typing in the channel, from the store's typing state, which expires each
// indicator on its own timer.

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { typingIn } from '../store/server-state';
import { authorName } from './names';
import { typingText } from './typing';
import { useChatModel } from './useChat';

export function TypingIndicator() {
  const { t, locale } = useI18n();
  const { clock } = useServices();
  const { state, channel } = useChatModel();
  const names = typingIn(state, channel.id, clock.now())
    .filter((memberId) => memberId !== state.me?.id)
    .map((memberId) => authorName(t, state, memberId));
  return <p className="typing">{typingText(t, locale, names)}</p>;
}
