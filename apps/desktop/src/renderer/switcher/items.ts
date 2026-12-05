// What the quick switcher offers: every joined server, its text channels and, where the
// server offers voice, its voice channels, in rail and display order; and every setting
// of the catalog in the current language.

import type { Translate } from '../i18n/types';
import { searchableSettings } from '../settings/search/SettingsSearch';
import type { ServerConnection } from '../store/server-connection';
import type { ServerConnections } from '../store/server-connections';
import { offersVoice } from '../store/server-offers';
import { isTextChannel, isUnread, type ServerState } from '../store/server-state';
import type { SwitcherItem, SwitcherSources } from './ranking';

/** A server's voice channels, where it offers voice. */
function voiceItems(origin: string, server: string, state: ServerState): SwitcherItem[] {
  const channels = offersVoice(state) ? state.voiceChannels : [];
  return channels.map((channel) => ({
    kind: 'voice',
    origin,
    channelId: channel.id,
    name: channel.name,
    server,
    unread: false,
    mentions: 0,
  }));
}

/** One server's entries: itself, its text channels, then its voice channels. */
function serverItems(connection: ServerConnection): SwitcherItem[] {
  const { origin, name: server } = connection.server;
  const state = connection.getState();
  const channels = state.channels.filter(isTextChannel).map(
    (channel): SwitcherItem => ({
      kind: 'channel',
      origin,
      channelId: channel.id,
      name: channel.name,
      server,
      unread: isUnread(state, channel),
      mentions: state.readStates.get(channel.id)?.mentions ?? 0,
    }),
  );
  // A server's own entry ranks by its name: its unread channels are entries of their own.
  const self: SwitcherItem = {
    kind: 'server',
    origin,
    name: server,
    server,
    unread: false,
    mentions: 0,
  };
  return [self, ...channels, ...voiceItems(origin, server, state)];
}

/** Every server and channel, in rail and display order, as the switcher offers them. */
export function switcherItems(connections: ServerConnections): SwitcherItem[] {
  return connections.list().flatMap(serverItems);
}

export function switcherSources(connections: ServerConnections, t: Translate): SwitcherSources {
  return { places: switcherItems(connections), settings: searchableSettings(t) };
}
