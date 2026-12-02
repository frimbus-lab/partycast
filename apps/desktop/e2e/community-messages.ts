// The test community's messages, fixed for the visual scenarios: a formatted conversation
// in #general across two days (code, a quote, a link, a spoiler, a mention, an edit, a
// reply, a silent message and reactions), and a busy #game-night with thirty unread.
// Hand-written for the same reason as the rest of the community: baselines need values
// that never change.

import { CLIPS_MESSAGES } from './community-attachments';

/** 2026-01-14 and 2026-01-15, 00:00 UTC; the visual suite runs the app in UTC. */
const DAY_ONE = 1_768_348_800;
const DAY_TWO = DAY_ONE + 86_400;
const at = (day: number, hours: number, minutes: number) => day + hours * 3600 + minutes * 60;

interface FixtureMessage {
  readonly id: number;
  readonly channelId: number;
  readonly authorId: number;
  readonly content: string;
  readonly createdAt: number;
  readonly mentions?: readonly number[];
  readonly reactions?: readonly { emoji: string; memberIds: number[] }[];
  readonly replyTo?: number;
  readonly editedAt?: number;
  readonly silent?: boolean;
  readonly attachments?: readonly object[];
}

const general: FixtureMessage[] = [
  {
    id: 30,
    authorId: 2,
    content: 'Who’s in for **game night** on Friday? Starts <t:1768593600:f>',
    createdAt: at(DAY_ONE, 21, 2),
  },
  { id: 31, authorId: 2, content: 'Bring snacks 🍿', createdAt: at(DAY_ONE, 21, 3) },
  {
    id: 32,
    authorId: 3,
    content: 'I’m in! ||I already bought the new expansion||',
    createdAt: at(DAY_ONE, 21, 10),
  },
  {
    id: 33,
    authorId: 4,
    content:
      'Server config for tonight:\n```toml\n[server]\n# friday only\nmax_players = 8\nmap = "de_dust2"\n```',
    createdAt: at(DAY_ONE, 21, 15),
  },
  {
    id: 34,
    authorId: 1,
    content: 'Morning! Notes from yesterday: https://wiki.example.com/game-night_(notes)',
    createdAt: at(DAY_TWO, 9, 30),
  },
  {
    id: 35,
    authorId: 1,
    content: '> bring snacks\nalready on it: `chips` and `guaraná`',
    createdAt: at(DAY_TWO, 9, 31),
    editedAt: at(DAY_TWO, 9, 40),
  },
  {
    id: 36,
    authorId: 5,
    content: '~~Can’t make it~~ I can make it after all! <@1>',
    createdAt: at(DAY_TWO, 10, 2),
    mentions: [1],
    reactions: [{ emoji: '🎉', memberIds: [1, 2, 3] }],
  },
  {
    id: 37,
    authorId: 2,
    content: '*Nice.* Same map as last time, then.',
    createdAt: at(DAY_TWO, 10, 5),
    replyTo: 33,
  },
  {
    id: 38,
    authorId: 2,
    content: 'Sending this one quietly, it is early.',
    createdAt: at(DAY_TWO, 10, 6),
    silent: true,
  },
  {
    id: 39,
    authorId: 4,
    content: 'Spoiler for the finale: ||the host wins again||',
    createdAt: at(DAY_TWO, 10, 20),
  },
  {
    id: 40,
    authorId: 3,
    content: 'LOL',
    createdAt: at(DAY_TWO, 10, 21),
    reactions: [
      { emoji: '😂', memberIds: [2, 4] },
      { emoji: '👀', memberIds: [1] },
    ],
  },
].map((message) => ({ ...message, channelId: 1 }));

const banter = [
  'Lobby is up',
  'joining',
  'mic check',
  'can you hear me?',
  'yes, loud and clear',
  'who picked this map',
  'not me',
  'ok one more round',
  'GG',
  'rematch?',
];

/**
 * #game-night: ids 50 to 82, read up to 52, two of the unread ones mentioning Ana. It runs
 * past midnight, so the last three are on a new day.
 */
const gameNight: FixtureMessage[] = Array.from({ length: 33 }, (_, index) => {
  const id = 50 + index;
  const mentions = id === 60 || id === 75 ? [1] : [];
  const text = banter[index % banter.length] ?? '';
  return {
    id,
    channelId: 2,
    // Runs of three by one author, so the list shows groups.
    authorId: 2 + (Math.floor(index / 3) % 4),
    content: mentions.length > 0 ? `<@1> ${text}` : text,
    createdAt: at(DAY_TWO, 23, 40) + index * 40,
    mentions,
  };
});

/** Messages as the API returns them, with every list present. */
export const COMMUNITY_MESSAGES = [
  ...general,
  ...gameNight,
  ...(CLIPS_MESSAGES as FixtureMessage[]),
].map((message) => ({
  ...message,
  mentions: message.mentions ?? [],
  reactions: message.reactions ?? [],
}));

/** One page of `channelId`'s history, as `GET /channels/{id}/messages` answers it. */
export function historyPage(channelId: number, query: URLSearchParams) {
  const all = COMMUNITY_MESSAGES.filter((message) => message.channelId === channelId);
  const limit = Number(query.get('limit') ?? 50);
  const before = Number(query.get('before') ?? Number.POSITIVE_INFINITY);
  const after = query.get('after');
  const around = query.get('around');
  if (after !== null) {
    return all.filter((message) => message.id > Number(after)).slice(0, limit);
  }
  if (around !== null) {
    const index = all.findIndex((message) => message.id === Number(around));
    const start = Math.max(0, index - Math.ceil((limit - 1) / 2));
    return index === -1 ? undefined : all.slice(start, start + limit);
  }
  return all.filter((message) => message.id < before).slice(-limit);
}
