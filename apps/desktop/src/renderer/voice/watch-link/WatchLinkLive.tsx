// A live watch link in its dialog: the address to copy, how many guests watch out of the
// most, what they receive, and "Stop web watching". Guests have no names: the member sees
// only how many watch, as the server counts them (voice.md §8).

import { useEffect, useId, useRef, useState } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { Button } from '../../ui/buttons';
import { DialogButtons } from '../../ui/Dialog';
import { Field } from '../../ui/fields';
import { useVoiceView } from '../hooks';
import { useWebGuests } from './hooks';
import { WatchChoices } from './WatchChoices';
import type { WatchChoices as Choices, LiveLink } from './watch-link-view';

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
      <Watching max={link.maxGuests} />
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

/** "3 of 10 watching", or nobody yet. */
function Watching({ max }: { max: number }) {
  const { t } = useI18n();
  const count = useWebGuests(useVoiceView());
  return (
    <p className="watch-guests" role="status">
      {count === 0 ? t('watchLink.nobody') : t('watchLink.watching', { count, max })}
    </p>
  );
}
