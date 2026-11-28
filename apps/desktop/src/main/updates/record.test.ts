import { describe, expect, it, vi } from 'vitest';

import { EMPTY_RECORD, openRecord, parseRecord, type RecordFile } from './record';

describe('the update record', () => {
  it('reads back what it wrote', async () => {
    let text: string | undefined;
    const file: RecordFile = {
      read: () => Promise.resolve(text),
      write: (next) => {
        text = next;
        return Promise.resolve();
      },
    };
    const store = await openRecord(file);
    expect(store.get()).toEqual(EMPTY_RECORD);
    void store.update({ checkedAt: 1_700_000_000_000 });
    const written = store.update({ attempted: '1.2.3' });
    expect(store.get()).toEqual({
      checkedAt: 1_700_000_000_000,
      attempted: '1.2.3',
      failedDownload: null,
    });
    await written;
    expect(parseRecord(text)).toEqual(store.get());
    expect((await openRecord(file)).get()).toEqual(store.get());
  });

  it.each([
    ['nothing', undefined],
    ['not JSON', '{'],
    ['not an object', '[]'],
    ['null', 'null'],
  ])('reads %s as empty', (_name, text) => {
    expect(parseRecord(text)).toEqual(EMPTY_RECORD);
  });

  it('drops each field that does not fit', () => {
    const text = JSON.stringify({ checkedAt: -1, attempted: '1.2.3; rm -rf /' });
    expect(parseRecord(text)).toEqual(EMPTY_RECORD);
    const text2 = JSON.stringify({ checkedAt: 7, attempted: '2.0.0-beta.1', failedDownload: 9 });
    expect(parseRecord(text2)).toEqual({
      checkedAt: 7,
      attempted: '2.0.0-beta.1',
      failedDownload: null,
    });
  });

  it('starts empty when the file cannot be read, and survives a failed write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = await openRecord({
      read: () => Promise.reject(new Error('EACCES')),
      write: () => Promise.reject(new Error('ENOSPC')),
    });
    expect(store.get()).toEqual(EMPTY_RECORD);
    await expect(store.update({ checkedAt: 3 })).resolves.toBeUndefined();
    expect(store.get().checkedAt).toBe(3);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
