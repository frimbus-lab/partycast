// The quick switcher (Ctrl+K, Cmd+K on macOS): a dialog with a search field over every
// joined server and its text channels, unread first. It follows the WAI-ARIA combobox
// pattern: the field keeps focus, Up and Down move the active option of the listbox,
// Enter opens it, and Escape closes the dialog.

import { type KeyboardEvent, useId, useMemo, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { ServerConnections } from '../store/server-connections';
import { isTextChannel, isUnread } from '../store/server-state';
import { Dialog } from '../ui/Dialog';
import { HashIcon } from '../ui/icons';
import { rankItems, type SwitcherItem } from './ranking';

/** Every server and text channel, in rail and display order, as the switcher offers them. */
export function switcherItems(connections: ServerConnections): SwitcherItem[] {
  return connections.list().flatMap((connection) => {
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
    return [
      { kind: 'server', origin, name: server, server, unread: false, mentions: 0 },
      ...channels,
    ];
  });
}

export function QuickSwitcher({ close }: { close: () => void }) {
  const { t } = useI18n();
  const switcher = useSwitcher(close);
  const ids = { list: useId(), input: useId() };
  const { results, shown } = switcher;
  return (
    <Dialog options={{ label: t('switcher.title'), close, className: 'switcher', bare: true }}>
      <label className="visually-hidden" htmlFor={ids.input}>
        {t('switcher.label')}
      </label>
      <input
        id={ids.input}
        className="text-input switcher__input"
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls={ids.list}
        aria-autocomplete="list"
        aria-activedescendant={results.length > 0 ? `${ids.list}-${shown}` : undefined}
        placeholder={t('switcher.placeholder')}
        value={switcher.query}
        onChange={(event) => switcher.search(event.target.value)}
        onKeyDown={switcher.keyDown}
        data-autofocus
      />
      <Results ids={ids} results={results} state={switcher} />
    </Dialog>
  );
}

/** The query, its results, the active one, and what choosing does. */
function useSwitcher(close: () => void) {
  const { connections, navigation } = useServices();
  const all = useMemo(() => switcherItems(connections), [connections]);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => rankItems(all, query), [all, query]);
  const shown = Math.min(active, Math.max(0, results.length - 1));
  const choose = (item: SwitcherItem) => {
    close();
    if (item.channelId === undefined) {
      navigation.showServer(item.origin);
    } else {
      navigation.open({ origin: item.origin, channelId: item.channelId });
    }
  };
  const keyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const item = results[shown];
    if (step !== undefined) {
      event.preventDefault();
      setActive((shown + step + results.length) % Math.max(1, results.length));
    } else if (event.key === 'Enter' && item && !event.nativeEvent.isComposing) {
      event.preventDefault();
      choose(item);
    }
  };
  const search = (text: string) => {
    setQuery(text);
    setActive(0);
  };
  return { query, results, shown, choose, keyDown, search };
}

interface ResultsProps {
  readonly ids: { readonly list: string };
  readonly results: readonly SwitcherItem[];
  readonly state: { readonly shown: number; choose(item: SwitcherItem): void };
}

function Results({ ids, results, state }: ResultsProps) {
  const { t } = useI18n();
  if (results.length === 0) {
    return <p className="switcher__empty">{t('switcher.empty')}</p>;
  }
  return (
    <div id={ids.list} role="listbox" aria-label={t('switcher.results')} className="switcher__list">
      {results.map((item, index) => (
        <div
          key={`${item.origin} ${item.channelId ?? ''}`}
          id={`${ids.list}-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === state.shown}
          className={item.unread ? 'switcher__option switcher__option--unread' : 'switcher__option'}
          onMouseDown={(event) => {
            event.preventDefault();
            state.choose(item);
          }}
        >
          <ItemText item={item} />
        </div>
      ))}
    </div>
  );
}

function ItemText({ item }: { item: SwitcherItem }) {
  const { t } = useI18n();
  return (
    <>
      <span className="switcher__name">
        {item.kind === 'channel' ? <HashIcon /> : null}
        {item.name}
      </span>
      <span className="switcher__where">
        {item.kind === 'channel' ? item.server : t('switcher.server')}
        {item.unread ? <span className="visually-hidden">, {t('switcher.unread')}</span> : null}
      </span>
      {item.mentions > 0 ? (
        <>
          <span className="visually-hidden">, {t('shell.mentions', { count: item.mentions })}</span>
          <span className="channel__mentions" aria-hidden="true">
            {item.mentions}
          </span>
        </>
      ) : null}
    </>
  );
}
