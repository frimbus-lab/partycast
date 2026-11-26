import { describe, expect, it, vi } from 'vitest';

import { DraftStore, emptyDraft } from './drafts';

describe('drafts', () => {
  it('keep each channel’s text and reply apart, by server and channel', () => {
    const drafts = new DraftStore();
    const reply = { messageId: 7, authorId: 2, ping: false };
    drafts.save('https://a.example', 1, { text: 'half a thought', mentions: [] });
    drafts.save('https://a.example', 2, { text: '', mentions: [], reply });
    expect(drafts.get('https://a.example', 1).text).toBe('half a thought');
    expect(drafts.get('https://a.example', 2).reply).toEqual(reply);
    expect(drafts.get('https://b.example', 1)).toBe(emptyDraft);
  });

  it('forget a channel’s draft once nothing is left in it', () => {
    const drafts = new DraftStore();
    drafts.save('https://a.example', 1, { text: 'x', mentions: [] });
    drafts.save('https://a.example', 1, { text: '', mentions: [] });
    expect(drafts.get('https://a.example', 1)).toBe(emptyDraft);
  });

  it('take a refused draft back only while nothing else is being written, and tell listeners', () => {
    const drafts = new DraftStore();
    const changed = vi.fn();
    drafts.subscribe(changed);
    const refused = { text: 'oops', mentions: [], failure: { reason: 'bad_request' as const } };
    expect(drafts.restore('https://a.example', 1, refused)).toBe(true);
    expect(drafts.get('https://a.example', 1)).toEqual(refused);
    drafts.save('https://a.example', 2, { text: 'newer', mentions: [] });
    expect(drafts.restore('https://a.example', 2, refused)).toBe(false);
    expect(drafts.get('https://a.example', 2).text).toBe('newer');
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
