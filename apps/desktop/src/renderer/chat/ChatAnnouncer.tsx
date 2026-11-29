// Polite live regions for screen readers, outside the feed: messages arriving in the
// open channel from others, in batches (`announce.ts`), and the typing line, which
// changes at most every `TYPING_ANNOUNCE_MS` so people starting and stopping do not
// chatter. The feed itself is not live: it changes as history loads and the reader
// scrolls, which must not be read out.

import { useEffect, useRef, useState } from 'react';

import { useServices } from '../app/services';
import type { TimerHandle } from '../connection/ports';
import { useI18n } from '../i18n/context';
import { ANNOUNCE_DELAY_MS, type Arrival, announcement, arrivalOf } from './announce';
import { liveEvent } from './live';
import { useTypingText } from './TypingIndicator';
import { useChatModel } from './useChat';

/** The shortest time between two changes of the typing announcement. */
export const TYPING_ANNOUNCE_MS = 10_000;

interface Spoken {
  /** Tells announcements apart, so the same words twice are read twice. */
  readonly serial: number;
  readonly lines: readonly string[];
}

export function ChatAnnouncer() {
  const spoken = useArrivalAnnouncements();
  const typing = useThrottled(useTypingText(), TYPING_ANNOUNCE_MS);
  return (
    <>
      <div className="visually-hidden" aria-live="polite">
        {spoken ? (
          <div key={spoken.serial}>
            {spoken.lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: an announcement's lines never change.
              <p key={index}>{line}</p>
            ))}
          </div>
        ) : null}
      </div>
      <p className="visually-hidden" aria-live="polite">
        {typing}
      </p>
    </>
  );
}

/** Others' new messages in this channel, gathered for `ANNOUNCE_DELAY_MS` and spoken. */
function useArrivalAnnouncements(): Spoken | undefined {
  const { connection, channel, state } = useChatModel();
  const { t, locale } = useI18n();
  const { clock } = useServices();
  const [spoken, setSpoken] = useState<Spoken>();
  const latest = useRef({ t, locale, state });
  latest.current = { t, locale, state };
  useEffect(() => {
    let batch: Arrival[] = [];
    let timer: TimerHandle | undefined;
    const speak = () => {
      const lines = announcement(latest.current.t, latest.current.locale, batch);
      setSpoken((before) => ({ serial: (before?.serial ?? 0) + 1, lines }));
      batch = [];
      timer = undefined;
    };
    const stop = connection.onFrame((frame) => {
      const event = liveEvent(frame, channel.id);
      const now = latest.current;
      if (event?.kind === 'created' && event.message.authorId !== now.state.me?.id) {
        batch.push(arrivalOf(now.t, now.state, event.message));
        timer ??= clock.setTimeout(speak, ANNOUNCE_DELAY_MS);
      }
    });
    return () => {
      stop();
      if (timer !== undefined) {
        clock.clearTimeout(timer);
      }
    };
  }, [connection, channel.id, clock]);
  return spoken;
}

/** `value`, changing at most once every `interval` milliseconds, to its latest. */
function useThrottled(value: string, interval: number): string {
  const { clock } = useServices();
  const [shown, setShown] = useState(value);
  const changedAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    if (value === shown) {
      return;
    }
    const show = () => {
      changedAt.current = clock.now();
      setShown(value);
    };
    const wait = changedAt.current + interval - clock.now();
    if (wait <= 0) {
      show();
      return;
    }
    const timer = clock.setTimeout(show, wait);
    return () => clock.clearTimeout(timer);
  }, [value, shown, interval, clock]);
  return shown;
}
