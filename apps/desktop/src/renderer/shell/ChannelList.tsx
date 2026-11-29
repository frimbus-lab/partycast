// The server's text channels, with unread, mention and mute markers. Choosing one is the
// seam the chat views plug into; each also opens its menu (ShellMenus.tsx) with a right
// click, the Menu key or Shift+F10.

import type { Channel } from '@partycast/protocol';
import { Hash } from 'lucide-react';
import type { KeyboardEvent, MouseEvent } from 'react';

import { resolve } from '../../shared/notifications';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { isUnread, type ServerState } from '../store/server-state';
import { HashIcon, MutedIcon } from '../ui/icons';
import { type MenuPlacement, placementBelow } from '../ui/Menu';
import { EmptyState } from '../ui/placeholders';
import { useEntryContext } from './ShellMenus';

export interface ChannelEvents {
  select(channelId: number): void;
  /** Opens the channel's menu at `at`; focus returns to `opener` when it closes. */
  menu(channel: Channel, at: MenuPlacement, opener: HTMLElement): void;
}

export interface ChannelListProps {
  readonly server: { readonly origin: string; readonly state: ServerState };
  readonly selected: number | undefined;
  readonly on: ChannelEvents;
}

export function ChannelList({ server, selected, on }: ChannelListProps) {
  const { t } = useI18n();
  const { origin, state } = server;
  const { settings, now } = useEntryContext();
  if (state.synced && state.channels.length === 0) {
    return <EmptyState icon={Hash} title={t('shell.noChannels')} />;
  }
  return (
    <ul className="channels">
      {state.channels.map((channel) => {
        const mark = {
          unread: isUnread(state, channel),
          mentions: state.readStates.get(channel.id)?.mentions ?? 0,
          current: channel.id === selected,
          muted: resolve(settings, { origin, channelId: channel.id }, now).mutedUntil !== undefined,
        };
        return (
          <li key={channel.id}>
            <ChannelButton channel={channel} mark={mark} on={on} />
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
  /** Muted on this device, itself or through its server. */
  readonly muted: boolean;
}

interface ChannelButtonProps {
  readonly channel: Channel;
  readonly mark: ChannelMark;
  readonly on: ChannelEvents;
}

/** A channel's menu opens with a right click, the Menu key or Shift+F10. */
function menuHandlers(channel: Channel, on: ChannelEvents) {
  return {
    onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      on.menu(channel, { x: event.clientX, y: event.clientY }, event.currentTarget);
    },
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        event.preventDefault();
        on.menu(channel, placementBelow(event.currentTarget), event.currentTarget);
      }
    },
  };
}

function ChannelButton({ channel, mark, on }: ChannelButtonProps) {
  const { t } = useI18n();
  const classes = [
    'channel',
    mark.unread ? 'channel--unread' : '',
    mark.muted ? 'channel--muted' : '',
  ];
  return (
    <button
      type="button"
      className={classes.filter(Boolean).join(' ')}
      aria-current={mark.current ? 'page' : undefined}
      aria-label={channelLabel(t, channel.name, mark)}
      data-channel={channel.id}
      onClick={() => on.select(channel.id)}
      {...menuHandlers(channel, on)}
    >
      <span className="channel__hash">
        <HashIcon />
      </span>
      <span className="channel__name">{channel.name}</span>
      {mark.muted ? <MutedIcon /> : null}
      {mark.mentions > 0 ? (
        <span className="channel__mentions" aria-hidden="true">
          {mark.mentions}
        </span>
      ) : null}
    </button>
  );
}

/** What a screen reader says for a channel: its name, unread, mentions, muted. */
export function channelLabel(
  t: Translate,
  name: string,
  mark: Omit<ChannelMark, 'current'>,
): string {
  const parts = [mark.unread ? t('shell.unread', { name }) : name];
  if (mark.mentions > 0) {
    parts.push(t('shell.mentions', { count: mark.mentions }));
  }
  if (mark.muted) {
    parts.push(t('notifications.muted'));
  }
  return parts.join(', ');
}
