// A live watch link in its dialog: the address to copy, how many guests watch out of the
// most, their names, what they receive, and "Stop web watching".
//
// Guests' names come from strangers. They are rendered as text, isolated from the text
// around them, each marked as a guest and never with a member's look, so a guest who types
// a member's nickname is still plainly a guest.

import { useEffect, useId, useRef, useState } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { Button } from '../../ui/buttons';
import { DialogButtons } from '../../ui/Dialog';
import { Field } from '../../ui/fields';
import { useVoiceView } from '../hooks';
import { WatchChoices } from './WatchChoices';
import type { WatchChoices as Choices, LiveLink } from './watch-link-view';
import type { Guest } from './watch-room';

/** How long "Copied" shows before the button reads "Copy" again. */
export const COPIED_MS = 2_000;

interface LivePanelProps {
  readonly link: LiveLink;
  readonly choices: Choices;
  readonly close: () => void;
}

export function LivePanel({ link, choices, close }: LivePanelProps) {
  const { t } = useI18n();
  const view = useVoiceView();
  return (
    <>
      <LinkToCopy url={link.url} origin={view.channel?.origin ?? ''} />
      {link.reconnecting ? (
        <p className="note note--warning" role="status">
          {t('watchLink.reconnecting')}
        </p>
      ) : null}
      <Watching link={link} />
      <WatchChoices
        options={{
          share: view.share,
          choices,
          noMicrophone: view.listenOnly || !link.microphoneAllowed,
          live: true,
          disabled: false,
        }}
      />
      <LiveButtons close={close} />
    </>
  );
}

/** "Stop web watching", and Done, which leaves the link live. */
function LiveButtons({ close }: { close: () => void }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const stop = () => {
    voice.watchLink.stop().catch((error: unknown) => {
      console.error('Could not stop web watching', error);
    });
  };
  return (
    <DialogButtons>
      <Button variant="danger" onClick={stop}>
        {t('watchLink.stop')}
      </Button>
      <Button small onClick={close}>
        {t('watchLink.done')}
      </Button>
    </DialogButtons>
  );
}

type CopyState = 'idle' | 'copied' | 'failed';

/** The address, read-only and selectable, with a Copy button that takes focus. */
function LinkToCopy({ url, origin }: { url: string; origin: string }) {
  const { t } = useI18n();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [state, copy] = useCopy(origin, url);
  useEffect(() => button.current?.focus(), []);
  return (
    <div className="created-link">
      <Field id={id} label={t('watchLink.link')}>
        <div className="created-link__row">
          <input
            id={id}
            className="text-input origin created-link__input"
            value={url}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button ref={button} variant="primary" onClick={copy}>
            {t(state === 'copied' ? 'watchLink.copied' : 'watchLink.copy')}
          </Button>
        </div>
      </Field>
      <p className={state === 'failed' ? 'field-error' : 'field-hint'} aria-live="polite">
        {t(state === 'failed' ? 'watchLink.copyFailed' : 'watchLink.linkHint')}
      </p>
    </div>
  );
}

/** Has the main process copy the link, and says for a moment whether that worked. */
function useCopy(origin: string, url: string): [CopyState, () => void] {
  const { bridge, clock } = useServices();
  const [state, setState] = useState<CopyState>('idle');
  useEffect(() => {
    if (state !== 'copied') {
      return;
    }
    const timer = clock.setTimeout(() => setState('idle'), COPIED_MS);
    return () => clock.clearTimeout(timer);
  }, [clock, state]);
  const copy = () => {
    bridge.servers.copyWatchLink(origin, url).then(
      (result) => setState(result.ok ? 'copied' : 'failed'),
      () => setState('failed'),
    );
  };
  return [state, copy];
}

/** "2 of 10 guests watching", or nobody yet, and who. */
function Watching({ link }: { link: LiveLink }) {
  const { t } = useI18n();
  const count = link.guests.length;
  return (
    <section className="watch-guests" aria-label={t('watchLink.guests')}>
      <p className="watch-guests__count" role="status">
        {count === 0
          ? t('watchLink.nobody')
          : t('watchLink.watching', { count, max: link.maxGuests })}
      </p>
      {count === 0 ? null : (
        <ul className="watch-guests__list">
          {link.guests.map((guest) => (
            <GuestItem key={guest.identity} guest={guest} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A guest's name as they typed it, as text, with "guest" beside it. */
function GuestItem({ guest }: { guest: Guest }) {
  const { t } = useI18n();
  return (
    <li className="watch-guests__guest">
      <bdi className="watch-guests__name">{guest.name}</bdi>
      <span className="watch-guests__tag">{t('watchLink.guest')}</span>
    </li>
  );
}
