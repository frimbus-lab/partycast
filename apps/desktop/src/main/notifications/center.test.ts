import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Locale } from '../../shared/locale';
import type { ShownRequest } from './center';
import {
  COALESCE_MS,
  NOTIFICATION_BURST,
  NOTIFICATION_INTERVAL_MS,
  NotificationCenter,
} from './center';
import { notificationContent } from './text';

const request = (messageId: number, channelId = 1): ShownRequest => ({
  origin: 'https://amigos.example',
  channelId,
  messageId,
  server: 'Os Amigos',
  channel: channelId === 1 ? 'general' : 'clips',
  author: 'Bruno',
  body: `message ${messageId}`,
  mention: false,
});

function setup(locale: Locale = 'en') {
  const shown: { title: string; body: string; click: () => void; closed: boolean }[] = [];
  const open = vi.fn();
  const center = new NotificationCenter({
    show: (content, click) => {
      const entry = { ...content, click, closed: false };
      shown.push(entry);
      return {
        close: () => {
          entry.closed = true;
        },
      };
    },
    open,
    timers: { setTimeout, clearTimeout: (handle) => clearTimeout(handle as number) },
    locale: () => locale,
    now: () => Date.now(),
  });
  return { center, shown, open };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('notification bursts', () => {
  it('show the first message at once, then gather the rest of the burst into one', () => {
    const { center, shown, open } = setup();
    center.notify(request(1));
    expect(shown.map((entry) => entry.body)).toEqual(['Bruno: message 1']);
    expect(shown[0]?.title).toBe('#general · Os Amigos');
    center.notify(request(2));
    center.notify(request(3));
    vi.advanceTimersByTime(COALESCE_MS - 1);
    expect(shown).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(shown.map((entry) => entry.body)).toEqual([
      'Bruno: message 1',
      '2 new messages. The latest, from Bruno: message 3',
    ]);
    expect(shown[0]?.closed).toBe(true);
    shown[1]?.click();
    expect(open).toHaveBeenCalledWith({
      origin: 'https://amigos.example',
      channelId: 1,
      messageId: 3,
    });
  });

  it('show one notification per interval while a burst goes on, and each channel apart', () => {
    const { center, shown } = setup();
    for (let n = 1; n <= 12; n += 1) {
      center.notify(request(n));
      center.notify(request(100 + n, 2));
      vi.advanceTimersByTime(COALESCE_MS / 4);
    }
    vi.advanceTimersByTime(COALESCE_MS * 3);
    const general = shown.filter((entry) => entry.title.startsWith('#general'));
    expect(general.length).toBe(4);
    expect(shown.filter((entry) => entry.title.startsWith('#clips'))).toHaveLength(4);
    center.notify(request(50));
    expect(shown.at(-1)?.body).toBe('Bruno: message 50');
  });

  it('shows a single late message as itself, and stops its timers', () => {
    const { center, shown } = setup();
    center.notify(request(1));
    center.notify(request(2));
    vi.advanceTimersByTime(COALESCE_MS);
    expect(shown.at(-1)?.body).toBe('Bruno: message 2');
    center.notify(request(3));
    center.stop();
    vi.advanceTimersByTime(COALESCE_MS * 2);
    expect(shown).toHaveLength(2);
  });

  it('copes when the system shows no notifications', () => {
    const center = new NotificationCenter({
      show: () => undefined,
      open: vi.fn(),
      timers: { setTimeout, clearTimeout: (handle) => clearTimeout(handle as number) },
      locale: () => 'en',
      now: () => Date.now(),
    });
    center.notify(request(1));
    center.notify(request(2));
    expect(() => vi.advanceTimersByTime(COALESCE_MS)).not.toThrow();
  });

  it('show at most a burst of five at once, then one a second, across every channel', () => {
    const { center, shown } = setup();
    for (let channel = 1; channel <= 12; channel += 1) {
      center.notify(request(channel, channel));
    }
    expect(shown).toHaveLength(NOTIFICATION_BURST);
    vi.advanceTimersByTime(NOTIFICATION_INTERVAL_MS);
    center.notify(request(99, 99));
    center.notify(request(98, 98));
    expect(shown).toHaveLength(NOTIFICATION_BURST + 1);
    expect(shown.at(-1)?.body).toBe('Bruno: message 99');
  });

  it('speak Brazilian Portuguese', () => {
    expect(notificationContent('pt-BR', request(9), 3).body).toBe(
      '3 mensagens novas. A mais recente, de Bruno: message 9',
    );
  });
});
