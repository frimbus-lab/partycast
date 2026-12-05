// The quick switcher's listbox: each place or setting, with where it is, unread and
// mention counts read out, and a line when nothing matches.

import { useI18n } from '../i18n/context';
import { GearIcon, HashIcon } from '../ui/icons';
import { SpeakerIcon } from '../ui/voice-icons';
import type { SwitcherItem, SwitcherResult } from './ranking';

interface ResultsProps {
  readonly list: string;
  readonly results: readonly SwitcherResult[];
  readonly state: { readonly shown: number; choose(item: SwitcherResult): void };
}

const keyOf = (item: SwitcherResult) =>
  item.kind === 'setting'
    ? `setting ${item.id}`
    : `${item.kind} ${item.origin} ${item.channelId ?? ''}`;

export function SwitcherResults({ list, results, state }: ResultsProps) {
  const { t } = useI18n();
  if (results.length === 0) {
    return <p className="switcher__empty">{t('switcher.empty')}</p>;
  }
  return (
    <div id={list} role="listbox" aria-label={t('switcher.results')} className="switcher__list">
      {results.map((item, index) => (
        <div
          key={keyOf(item)}
          id={`${list}-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === state.shown}
          className={
            item.kind !== 'setting' && item.unread
              ? 'switcher__option switcher__option--unread'
              : 'switcher__option'
          }
          onMouseDown={(event) => {
            event.preventDefault();
            state.choose(item);
          }}
        >
          {item.kind === 'setting' ? <SettingText item={item} /> : <PlaceText item={item} />}
        </div>
      ))}
    </div>
  );
}

function SettingText({ item }: { item: Extract<SwitcherResult, { kind: 'setting' }> }) {
  const { t } = useI18n();
  return (
    <>
      <span className="switcher__name">
        <GearIcon />
        {item.label}
      </span>
      <span className="switcher__where">{t('switcher.setting', { section: item.section })}</span>
    </>
  );
}

function PlaceIcon({ kind }: { kind: SwitcherItem['kind'] }) {
  if (kind === 'channel') {
    return <HashIcon />;
  }
  return kind === 'voice' ? <SpeakerIcon /> : null;
}

function PlaceText({ item }: { item: SwitcherItem }) {
  const { t } = useI18n();
  return (
    <>
      <span className="switcher__name">
        <PlaceIcon kind={item.kind} />
        {item.name}
        {item.kind === 'voice' ? (
          <span className="visually-hidden">, {t('switcher.voice')}</span>
        ) : null}
      </span>
      <span className="switcher__where">
        {item.kind === 'server' ? t('switcher.server') : item.server}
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
