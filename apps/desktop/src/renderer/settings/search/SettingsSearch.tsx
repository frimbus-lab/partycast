// The search at the top of the User Settings' sections (WAI-ARIA combobox pattern): typing
// lists the settings whose label or extra words match, in the current language; Up, Down
// and Enter choose one, which opens its section at the control. Escape clears the field
// first, and only an empty field lets it close the settings. A polite status says how
// many were found.

import { type KeyboardEvent, useId, useMemo, useState } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import { rankSettings, type SearchableSetting } from '../../switcher/settings';
import { comboboxProps, useListboxKeys } from '../../ui/useListboxKeys';
import { CATALOG_ENTRIES } from './catalog';

/** Every setting of the catalog, as the search matches it in the current language. */
export function searchableSettings(t: Translate): SearchableSetting[] {
  return CATALOG_ENTRIES.map((entry) => ({
    id: entry.id,
    label: t(entry.label),
    words: t(`settingWords.${entry.id}`),
    section: t(`settings.sections.${entry.section}`),
  }));
}

export function SettingsSearch() {
  const { t } = useI18n();
  const search = useSettingsSearch();
  const ids = { input: useId(), list: useId(), status: useId() };
  const { results, open } = search;
  return (
    <div className="settings-search">
      <label className="visually-hidden" htmlFor={ids.input}>
        {t('settingsSearch.label')}
      </label>
      <input
        id={ids.input}
        type="text"
        className="text-input settings-search__input"
        {...comboboxProps(ids.list, search.keys, results.length)}
        onKeyDown={search.keyDown}
        placeholder={t('settingsSearch.placeholder')}
        autoComplete="off"
        spellCheck={false}
        value={search.query}
        onChange={(event) => search.type(event.target.value)}
      />
      {open ? <Results list={ids.list} search={search} /> : null}
      <p className="visually-hidden" role="status">
        {open ? countText(t, results.length) : ''}
      </p>
    </div>
  );
}

function countText(t: Translate, count: number): string {
  return count === 0 ? t('settingsSearch.none') : t('settingsSearch.count', { count });
}

/** The query, its matches, and choosing one through the overlays. */
function useSettingsSearch() {
  const { t } = useI18n();
  const { overlays } = useServices();
  const all = useMemo(() => searchableSettings(t), [t]);
  const [query, setQuery] = useState('');
  const open = query.trim() !== '';
  const results = useMemo(() => (open ? rankSettings(all, query) : []), [all, query, open]);
  const choose = (setting: SearchableSetting) => {
    setQuery('');
    overlays.goToSetting(setting.id);
  };
  const keys = useListboxKeys(results, choose);
  const keyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && query !== '') {
      // Taken here, so the settings stay open (UserSettings.tsx).
      event.preventDefault();
      setQuery('');
      return;
    }
    keys.keyDown(event);
  };
  const type = (text: string) => {
    setQuery(text);
    keys.reset();
  };
  return { query, open, results, keys, choose, keyDown, type };
}

type Search = ReturnType<typeof useSettingsSearch>;

function Results({ list, search }: { list: string; search: Search }) {
  const { t } = useI18n();
  if (search.results.length === 0) {
    return <p className="settings-search__empty">{t('settingsSearch.none')}</p>;
  }
  return (
    <div
      id={list}
      role="listbox"
      aria-label={t('settingsSearch.results')}
      className="settings-search__list"
    >
      {search.results.map((setting, index) => (
        <Option
          key={setting.id}
          id={`${list}-${index}`}
          setting={setting}
          active={index === search.keys.shown}
          choose={search.choose}
        />
      ))}
    </div>
  );
}

interface OptionProps {
  readonly id: string;
  readonly setting: SearchableSetting;
  readonly active: boolean;
  choose(setting: SearchableSetting): void;
}

function Option({ id, setting, active, choose }: OptionProps) {
  return (
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      className="settings-search__option"
      onMouseDown={(event) => {
        event.preventDefault();
        choose(setting);
      }}
    >
      <span className="settings-search__label">{setting.label}</span>
      <span className="settings-search__section">{setting.section}</span>
    </div>
  );
}
