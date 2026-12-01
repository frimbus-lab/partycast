// What a screen reader hears as files are attached: how many were added, each one that
// finished or failed, and each one removed. The latest change replaces the last.

import { useEffect, useRef, useState } from 'react';

import { useI18n } from '../../i18n/context';
import type { Upload } from './upload-state';

export function useUploadAnnouncement(uploads: readonly Upload[]): string {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const before = useRef<readonly Upload[]>(uploads);
  useEffect(() => {
    const previous = new Map(before.current.map((upload) => [upload.localId, upload]));
    const now = new Set(uploads.map((upload) => upload.localId));
    before.current = uploads;
    const added = uploads.filter((upload) => !previous.has(upload.localId)).length;
    const lines: string[] = added > 0 ? [t('attachments.announceAdded', { count: added })] : [];
    for (const upload of uploads) {
      const old = previous.get(upload.localId);
      if (old && old.state !== upload.state && upload.state === 'done') {
        lines.push(t('attachments.announceUploaded', { name: upload.name }));
      } else if (old && old.state !== upload.state && upload.state === 'failed') {
        lines.push(t('attachments.announceFailed', { name: upload.name }));
      }
    }
    for (const [localId, upload] of previous) {
      if (!now.has(localId) && upload.state !== 'done') {
        lines.push(t('attachments.announceRemoved', { name: upload.name }));
      }
    }
    if (lines.length > 0) {
      setText(lines.join(' '));
    }
  }, [uploads, t]);
  return text;
}
