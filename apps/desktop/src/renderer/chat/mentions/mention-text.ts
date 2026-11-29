// Mentions as the member writes them and as they are sent. The composer shows a mention
// as `@Nickname` and remembers, for each one, the member and where it stands in the text;
// sending turns each into `<@id>` (docs/spec/chat.md §6.2). Places, not names, decide,
// since nicknames need not be unique. Only mentions chosen from the suggestions convert:
// `@Ana` typed by hand stays text.

/** A mention in the composer: the member, the name shown after `@`, and where the `@` is. */
export interface MentionRef {
  readonly id: number;
  readonly name: string;
  /** Index of the `@` in the text, in UTF-16 units. */
  readonly start: number;
}

/** A `<@id>` token as sent, with the id in its one group (docs/spec/chat.md §6.2). */
const MENTION_TOKEN = /<@([1-9]\d{0,14})>/g;

/** Where a mention's `@name` ends. */
const endOf = (ref: MentionRef) => ref.start + ref.name.length + 1;

/** Whether `ref` still stands in `text`, as `@name` at its place. */
function standsIn(text: string, ref: MentionRef): boolean {
  return text.slice(ref.start, endOf(ref)) === `@${ref.name}`;
}

/** `text` as sent: each remembered mention still written at its place becomes `<@id>`. */
export function toWire(text: string, mentions: readonly MentionRef[]): string {
  let result = '';
  let index = 0;
  for (const ref of [...mentions].sort((a, b) => a.start - b.start)) {
    if (ref.start >= index && standsIn(text, ref)) {
      result += `${text.slice(index, ref.start)}<@${ref.id}>`;
      index = endOf(ref);
    }
  }
  return result + text.slice(index);
}

/**
 * Sent content as the composer shows it, for an edit: each `<@id>` of a member the
 * message mentions reads `@Nickname`, remembered at its place so saving sends `<@id>`.
 */
export function fromWire(
  content: string,
  mentioned: readonly number[],
  nickname: (id: number) => string | undefined,
): { readonly text: string; readonly mentions: MentionRef[] } {
  const mentions: MentionRef[] = [];
  let text = '';
  let index = 0;
  for (const match of content.matchAll(MENTION_TOKEN)) {
    const id = Number(match[1]);
    const name = mentioned.includes(id) ? nickname(id) : undefined;
    if (name !== undefined) {
      text += content.slice(index, match.index);
      mentions.push({ id, name, start: text.length });
      text += `@${name}`;
      index = match.index + match[0].length;
    }
  }
  return { text: text + content.slice(index), mentions };
}

/**
 * The members that sent content mentions, as this device knows them, for a message the
 * server has not created yet: each `<@id>` of a member in `isMember`, once. The server
 * decides for good when it creates the message (docs/spec/chat.md §3); until then a
 * pending message shows `@Nickname` rather than the raw token.
 */
export function localMentions(content: string, isMember: (id: number) => boolean): number[] {
  const ids = new Set<number>();
  for (const match of content.matchAll(MENTION_TOKEN)) {
    const id = Number(match[1]);
    if (isMember(id)) {
      ids.add(id);
    }
  }
  return [...ids];
}

/**
 * The mentions of `before`, carried over to `after`, the text after one edit: those
 * before the changed part stay, those after it move with it, and those it touched go.
 */
export function shiftMentions(
  before: string,
  after: string,
  mentions: readonly MentionRef[],
): MentionRef[] {
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before[prefix] === after[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (suffix < shortest - prefix && before.at(-1 - suffix) === after.at(-1 - suffix)) {
    suffix += 1;
  }
  const changedEnd = before.length - suffix;
  const delta = after.length - before.length;
  return mentions.flatMap((ref) => {
    if (endOf(ref) <= prefix) {
      return [ref];
    }
    return ref.start >= changedEnd ? [{ ...ref, start: ref.start + delta }] : [];
  });
}
