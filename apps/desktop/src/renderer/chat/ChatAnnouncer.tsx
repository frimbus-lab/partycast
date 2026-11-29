// Polite live regions (logs) for screen readers, outside the feed: messages arriving in the
// open channel from others, in batches (`arrival-queue.ts`), and the typing line, which
// changes at most every `TYPING_ANNOUNCE_MS` so people starting and stopping do not
// chatter. The feed itself is not live: it changes as history loads and the reader
// scrolls, which must not be read out.

import { useEffect, useRef, useState } from 'react';

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { announcement } from './announce';
import { ArrivalQueue } from './arrival-queue';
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
  const { t } = useI18n();
  const spoken = useArrivalAnnouncements();
  const typing = useThrottled(useTypingText(), TYPING_ANNOUNCE_MS);
  return (
    <>
      <div className="visually-hidden" role="log" aria-label={t('chat.arrivalsRegion')}>
        {spoken ? (
          <div key={spoken.serial}>
            {spoken.lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: an announcement's lines never change.
              <p key={index}>{line}</p>
            ))}
          </div>
        ) : null}
      </div>
      <div className="visually-hidden" role="log" aria-label={t('chat.typingRegion')}>
        <p>{typing}</p>
      </div>
    </>
  );
}

/** Others' new messages in this channel, spoken in batches (`arrival-queue.ts`). */
function useArrivalAnnouncements(): Spoken | undefined {
  const { connection, channel, state } = useChatModel();
  const { t, locale } = useI18n();
  const { clock } = useServices();
  const [spoken, setSpoken] = useState<Spoken>();
  const latest = useRef({ t, locale, state });
  latest.current = { t, locale, state };
  useEffect(() => {
    const queue = new ArrivalQueue(clock, (batch) => {
      const lines = announcement(latest.current.t, latest.current.locale, batch);
      setSpoken((before) => ({ serial: (before?.serial ?? 0) + 1, lines }));
      return lines;
    });
    const stop = connection.onFrame((frame) => {
      queue.heard(liveEvent(frame, channel.id), latest.current);
    });
    return () => {
      stop();
      queue.stop();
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
