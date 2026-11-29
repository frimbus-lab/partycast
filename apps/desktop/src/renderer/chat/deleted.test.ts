import { describe, expect, it, vi } from 'vitest';

import { DeletedMessages, MAX_DELETED_PER_CHANNEL } from './deleted';

const ORIGIN = 'https://amigos.example.com';

describe('deleted messages', () => {
  it('keeps each channel’s apart, in order of id, each once', () => {
    const store = new DeletedMessages();
    const changed = vi.fn();
    store.subscribe(changed);
    store.add(ORIGIN, 1, { id: 7, createdAt: 70 });
    store.add(ORIGIN, 1, { id: 3, createdAt: 30 });
    store.add(ORIGIN, 1, { id: 7, createdAt: 70 });
    store.add(ORIGIN, 2, { id: 5, createdAt: 50 });
    expect(store.get(ORIGIN, 1)).toEqual([
      { id: 3, createdAt: 30 },
      { id: 7, createdAt: 70 },
    ]);
    expect(store.get(ORIGIN, 2)).toEqual([{ id: 5, createdAt: 50 }]);
    expect(store.get('https://other.example.com', 1)).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(3);
    expect(store.get(ORIGIN, 1)).toBe(store.get(ORIGIN, 1));
  });

  it('forgets the oldest beyond the limit', () => {
    const store = new DeletedMessages();
    for (let id = 1; id <= MAX_DELETED_PER_CHANNEL + 1; id += 1) {
      store.add(ORIGIN, 1, { id, createdAt: id });
    }
    const kept = store.get(ORIGIN, 1);
    expect(kept).toHaveLength(MAX_DELETED_PER_CHANNEL);
    expect(kept[0]?.id).toBe(2);
  });
});
