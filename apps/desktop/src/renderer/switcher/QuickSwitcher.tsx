// The quick switcher (Ctrl+K, Cmd+K on macOS): a dialog with a search field over every
// joined server, its text and voice channels, and the settings. A leading # keeps text
// channels, ! voice channels, * servers and > settings; a quiet line under the empty field
// says so, which a screen reader hears as the field's description. It follows the
// WAI-ARIA combobox pattern: the field keeps focus, Up and Down move the active option of
// the listbox, Enter opens it, and Escape closes the dialog. Choosing a voice channel
// shows its server with focus on that channel, without joining it: joining stays the
// channel's own button.

import { useId, useMemo, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { Dialog } from '../ui/Dialog';
import { focusWhenShown } from '../ui/focus-when-shown';
import { comboboxProps, useListboxKeys } from '../ui/useListboxKeys';
import { switcherSources } from './items';
import { rankSwitcher, type SwitcherResult } from './ranking';
import { SwitcherResults } from './SwitcherResults';

export function QuickSwitcher({ close }: { close: () => void }) {
  const { t } = useI18n();
  const switcher = useSwitcher(close);
  const ids = { list: useId(), input: useId(), hint: useId() };
  const { results, keys, query } = switcher;
  const empty = query === '';
  return (
    <Dialog options={{ label: t('switcher.title'), close, className: 'switcher', bare: true }}>
      <label className="visually-hidden" htmlFor={ids.input}>
        {t('switcher.label')}
      </label>
      <input
        id={ids.input}
        className="text-input switcher__input"
        {...comboboxProps(ids.list, keys, results.length)}
        aria-describedby={empty ? ids.hint : undefined}
        placeholder={t('switcher.placeholder')}
        value={query}
        onChange={(event) => switcher.search(event.target.value)}
        data-autofocus
      />
      {empty ? (
        <p id={ids.hint} className="switcher__hint">
          {t('switcher.prefixes')}
        </p>
      ) : null}
      <SwitcherResults list={ids.list} results={results} state={{ ...keys, ...switcher }} />
    </Dialog>
  );
}

/** The query, its results, the active one, and what choosing does. */
function useSwitcher(close: () => void) {
  const { t } = useI18n();
  const { connections, navigation, overlays } = useServices();
  const sources = useMemo(() => switcherSources(connections, t), [connections, t]);
  const [query, setQuery] = useState('');
  const results = useMemo(() => rankSwitcher(sources, query), [sources, query]);
  const choose = (item: SwitcherResult) => {
    if (item.kind === 'setting') {
      // Replaces the switcher with the settings.
      overlays.goToSetting(item.id);
      return;
    }
    close();
    if (item.channelId === undefined) {
      navigation.showServer(item.origin);
    } else if (item.kind === 'voice') {
      focusWhenShown(`[data-voice-channel="${item.channelId}"]`);
      navigation.showServer(item.origin);
    } else {
      navigation.open({ origin: item.origin, channelId: item.channelId });
    }
  };
  const keys = useListboxKeys(results, choose);
  const search = (text: string) => {
    setQuery(text);
    keys.reset();
  };
  return { query, results, keys, choose, search };
}
