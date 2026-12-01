// The files about to be sent, above the composer's text: each with its name, size, a
// thumbnail for an image the client checked, its progress, and why it cannot go if it
// cannot, in plain language. Removing one cancels its upload. A polite status line tells
// screen readers what changed, as the chat's own announcements do.

import type { AttachmentLimits } from '@partycast/protocol';

import { useI18n } from '../../i18n/context';
import type { Translate } from '../../i18n/types';
import { FileKindIcon, RetryIcon } from '../../ui/attachment-icons';
import { CloseIcon } from '../../ui/icons';
import { formatSize } from './limits';
import { isRetriable, type Upload } from './upload-state';
import { useUploadAnnouncement } from './useUploadAnnouncement';
import type { UploadsModel } from './useUploads';

export function AttachmentStrip({ uploads }: { uploads: UploadsModel }) {
  const { t } = useI18n();
  const announcement = useUploadAnnouncement(uploads.items);
  return (
    <>
      {uploads.items.length > 0 ? (
        <ul className="attachment-strip" aria-label={t('attachments.pending')}>
          {uploads.items.map((upload) => (
            <PendingFile key={upload.localId} upload={upload} uploads={uploads} />
          ))}
        </ul>
      ) : null}
      <div className="visually-hidden" role="log" aria-label={t('attachments.pending')}>
        {announcement ? <p>{announcement}</p> : null}
      </div>
    </>
  );
}

function PendingFile({ upload, uploads }: { upload: Upload; uploads: UploadsModel }) {
  const { t, locale } = useI18n();
  const failed = upload.state === 'failed';
  const classes = ['attachment-strip__item', failed ? 'attachment-strip__item--failed' : ''];
  return (
    <li className={classes.join(' ').trim()}>
      {upload.preview ? (
        <img className="attachment-strip__thumb" src={upload.preview} alt="" />
      ) : (
        <span className="attachment-strip__thumb attachment-strip__thumb--icon">
          <FileKindIcon mediaType={upload.attachment?.mediaType ?? ''} size="lg" />
        </span>
      )}
      <span className="attachment-strip__text">
        <span className="attachment-strip__name">{upload.name}</span>
        <span className="attachment-strip__meta">{formatSize(upload.size, locale)}</span>
        <UploadStatus upload={upload} limits={uploads.limits} t={t} />
      </span>
      <span className="attachment-strip__actions">
        {isRetriable(upload) ? (
          <button
            type="button"
            className="attachment-strip__button"
            aria-label={t('attachments.retry', { name: upload.name })}
            onClick={() => uploads.retry(upload.localId)}
          >
            <RetryIcon />
          </button>
        ) : null}
        <button
          type="button"
          className="attachment-strip__button"
          aria-label={t('attachments.remove', { name: upload.name })}
          onClick={() => uploads.remove(upload.localId)}
        >
          <CloseIcon />
        </button>
      </span>
    </li>
  );
}

interface StatusProps {
  readonly upload: Upload;
  readonly limits: AttachmentLimits | undefined;
  readonly t: Translate;
}

/** Progress while uploading, or why the file cannot go. */
function UploadStatus({ upload, limits, t }: StatusProps) {
  const { locale } = useI18n();
  if (upload.state === 'uploading') {
    const percent = upload.size === 0 ? 100 : Math.floor((upload.sent / upload.size) * 100);
    const label = t('attachments.uploading', { percent });
    return (
      <progress className="attachment-strip__progress" max={100} value={percent} aria-label={label}>
        {label}
      </progress>
    );
  }
  if (upload.state === 'waiting') {
    return <span className="attachment-strip__meta">{t('attachments.waiting')}</span>;
  }
  if (upload.state === 'done') {
    return <span className="visually-hidden">{t('attachments.ready')}</span>;
  }
  return (
    <span className="attachment-strip__problem">{problemText(t, upload, limits, locale)}</span>
  );
}

export function problemText(
  t: Translate,
  upload: Upload,
  limits: AttachmentLimits | undefined,
  locale: string,
): string {
  switch (upload.problem) {
    case 'tooLarge':
      return t('attachments.problem.tooLarge', {
        limit: formatSize(limits?.maxFileSize ?? 0, locale),
      });
    case 'tooMany':
      return t('attachments.problem.tooMany', { count: limits?.maxFilesPerMessage ?? 0 });
    case 'empty':
    case 'storageFull':
    case 'notAllowed':
    case 'tooManyPending':
    case 'network':
      return t(`attachments.problem.${upload.problem}`);
    default:
      return t('attachments.problem.refused');
  }
}
