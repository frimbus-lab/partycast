// The server's text channels, with unread and mention markers. Choosing one is the seam
// the chat views plug into.

import type { Channel } from '@partycast/protocol';

import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { isUnread, type ServerState } from '../store/server-state';

export interface ChannelListProps {
  readonly state: ServerState;
  readonly selected: number | undefined;
  readonly select: (channelId: number) => void;
}

export function ChannelList({ state, selected, select }: ChannelListProps) {
  const { t } = useI18n();
  if (state.synced && state.channels.length === 0) {
    return <p className="sidebar__empty">{t('shell.noChannels')}</p>;
  }
  return (
    <ul className="channels">
      {state.channels.map((channel) => {
        const mark = {
          unread: isUnread(state, channel),
          mentions: state.readStates.get(channel.id)?.mentions ?? 0,
          current: channel.id === selected,
        };
        return (
          <li key={channel.id}>
            <ChannelButton channel={channel} mark={mark} select={select} />
          </li>
        );
      })}
    </ul>
  );
}

interface ChannelMark {
  readonly unread: boolean;
  readonly mentions: number;
  /** The channel shown in the main area. */
  readonly current: boolean;
}

interface ChannelButtonProps {
  readonly channel: Channel;
  readonly mark: ChannelMark;
  readonly select: (channelId: number) => void;
}

function ChannelButton({ channel, mark, select }: ChannelButtonProps) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={mark.unread ? 'channel channel--unread' : 'channel'}
      aria-current={mark.current ? 'page' : undefined}
      aria-label={channelLabel(t, channel.name, mark)}
      onClick={() => select(channel.id)}
    >
      <span className="channel__hash" aria-hidden="true">
        #
      </span>
      <span className="channel__name">{channel.name}</span>
      {mark.mentions > 0 ? (
        <span className="channel__mentions" aria-hidden="true">
          {mark.mentions}
        </span>
      ) : null}
    </button>
  );
}

/** What a screen reader says for a channel: its name, whether it is unread, its mentions. */
export function channelLabel(t: Translate, name: string, mark: ChannelMark): string {
  const parts = [mark.unread ? t('shell.unread', { name }) : name];
  if (mark.mentions > 0) {
    parts.push(t('shell.mentions', { count: mark.mentions }));
  }
  return parts.join(', ');
}
