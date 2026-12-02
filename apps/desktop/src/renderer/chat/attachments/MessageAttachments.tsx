// A message's files (ADR 0025): images the client checked itself inline at a bounded
// size, opening full size in a dialog; every other file, and any image that cannot be
// shown, as a chip with its kind, name, size and a Save button. Names are text, never
// markup. Saving goes through the main process, which asks where; nothing opens or runs.

import type { Attachment } from '@partycast/protocol';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { FileKindIcon, SaveIcon } from '../../ui/attachment-icons';
import { Dialog } from '../../ui/Dialog';
import { CloseIcon } from '../../ui/icons';
import { useChatModel } from '../useChat';
import { type ImageType, isPreviewable } from './image-header';

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const isImageType = (type: string): type is ImageType => IMAGE_TYPES.includes(type);

import { formatSize } from './limits';
import { type SaveState, useSave } from './useSave';

/** A box's size in pixels. */
interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The size of an image the server says is small enough to try, if it is one; the client
 * checks the bytes again before showing it.
 */
function previewSize(attachment: Attachment): Size | undefined {
  const { mediaType, width, height, size } = attachment;
  if (!isImageType(mediaType) || width === undefined || height === undefined) {
    return undefined;
  }
  return isPreviewable({ type: mediaType, width, height }, size) ? { width, height } : undefined;
}

/**
 * The files, each its own group: not a list, since the feed's articles are list items
 * already and a screen reader names each file by its own controls.
 */
export function MessageAttachments({ attachments }: { attachments: readonly Attachment[] }) {
  if (attachments.length === 0) {
    return null;
  }
  return (
    <div className="message-attachments">
      {attachments.map((attachment) => {
        const size = previewSize(attachment);
        return (
          <div key={attachment.id} className="message-attachments__item">
            {size ? (
              <ImageAttachment attachment={attachment} size={size} />
            ) : (
              <FileChip attachment={attachment} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The image, once loaded and checked; until then a box of its size; failing that, a chip. */
function ImageAttachment({ attachment, size }: { attachment: Attachment; size: Size }) {
  const { t } = useI18n();
  const { previews } = useServices();
  const { connection } = useChatModel();
  const origin = connection.server.origin;
  const preview = useSyncExternalStore(previews.subscribe, () =>
    previews.get(origin, attachment.id),
  );
  const [open, setOpen] = useState(false);
  useEffect(() => previews.load(origin, attachment.id), [previews, origin, attachment.id]);
  if (preview.state === 'failed') {
    return <FileChip attachment={attachment} />;
  }
  const ratio = `${size.width} / ${size.height}`;
  return (
    <>
      <button
        type="button"
        className="attachment-image"
        style={{ aspectRatio: ratio, width: `min(100%, ${size.width}px)` }}
        aria-label={t('attachments.open', { name: attachment.name })}
        disabled={preview.state !== 'ready'}
        onClick={() => setOpen(true)}
      >
        {preview.state === 'ready' ? (
          <img src={preview.url} alt={t('attachments.image', { name: attachment.name })} />
        ) : null}
      </button>
      {open && preview.state === 'ready' ? (
        <Lightbox attachment={attachment} url={preview.url} close={() => setOpen(false)} />
      ) : null}
    </>
  );
}

interface LightboxProps {
  readonly attachment: Attachment;
  readonly url: string;
  close(): void;
}

/**
 * The image full size, within the window, with Save and Close in the bar under it: the
 * dialog's own × would sit on the picture.
 */
function Lightbox({ attachment, url, close }: LightboxProps) {
  const { t } = useI18n();
  const save = useSave(attachment);
  return (
    <Dialog options={{ label: attachment.name, close, className: 'lightbox', bare: true }}>
      <img
        className="lightbox__image"
        src={url}
        alt={t('attachments.image', { name: attachment.name })}
      />
      <div className="lightbox__bar">
        <span className="lightbox__name">{attachment.name}</span>
        <SaveButton attachment={attachment} save={save.save} />
        <button
          type="button"
          className="attachment-chip__button"
          aria-label={t('attachments.close')}
          onClick={close}
          data-autofocus
        >
          <CloseIcon size="lg" />
        </button>
      </div>
      <SaveNote attachment={attachment} state={save.state} />
    </Dialog>
  );
}

function FileChip({ attachment }: { attachment: Attachment }) {
  const { locale } = useI18n();
  const save = useSave(attachment);
  const size = formatSize(attachment.size, locale);
  return (
    <div className="attachment-chip">
      <span className="attachment-chip__icon">
        <FileKindIcon mediaType={attachment.mediaType} size="lg" />
      </span>
      <span className="attachment-chip__text">
        <span className="attachment-chip__name" title={attachment.name}>
          {attachment.name}
        </span>
        <span className="attachment-chip__size">{size}</span>
      </span>
      <SaveButton attachment={attachment} save={save.save} />
      <SaveNote attachment={attachment} state={save.state} />
    </div>
  );
}

function SaveButton({ attachment, save }: { attachment: Attachment; save: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="attachment-chip__button"
      aria-label={t('attachments.save', { name: attachment.name })}
      onClick={save}
    >
      <SaveIcon size="lg" />
    </button>
  );
}

/** Whether the last save worked, said once, politely; a failure says why. */
function SaveNote({ attachment, state }: { attachment: Attachment; state: SaveState }) {
  const { t } = useI18n();
  if (state.kind === 'failed') {
    return (
      <p className="attachment-chip__problem" role="alert">
        {t('attachments.saveFailed', { name: attachment.name, reason: state.reason })}
      </p>
    );
  }
  if (state.kind !== 'saved') {
    return null;
  }
  return (
    <span className="visually-hidden" role="status">
      {t('attachments.saved', { name: attachment.name })}
    </span>
  );
}
