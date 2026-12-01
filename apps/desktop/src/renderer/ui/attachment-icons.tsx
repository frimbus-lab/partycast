// Icons for files sent with messages (ADR 0025), through the one Icon wrapper. Kept apart
// from icons.tsx while the app's icon set is being reworked. Decorative, as every icon.

import {
  Download,
  File,
  FileArchive,
  FileImage,
  FileMusic,
  FileText,
  FileVideoCamera,
  Paperclip,
  RotateCw,
} from 'lucide-react';

import { Icon } from './Icon';
import type { Sized } from './icons';

const sized = ({ size }: Sized) => (size ? { size } : {});

/** A paper clip: attach files. */
export function AttachIcon(props: Sized) {
  return <Icon icon={Paperclip} {...sized(props)} />;
}

/** An arrow into a tray: save the file. */
export function SaveIcon(props: Sized) {
  return <Icon icon={Download} {...sized(props)} />;
}

/** A circling arrow: try again. */
export function RetryIcon(props: Sized) {
  return <Icon icon={RotateCw} {...sized(props)} />;
}

/** A file, drawn after its kind as the server found it from its bytes. */
export function FileKindIcon({ mediaType, ...props }: Sized & { mediaType: string }) {
  return <Icon icon={fileGlyph(mediaType)} {...sized(props)} />;
}

function fileGlyph(mediaType: string) {
  const [kind] = mediaType.split('/');
  if (kind === 'image') {
    return FileImage;
  }
  if (kind === 'video') {
    return FileVideoCamera;
  }
  if (kind === 'audio') {
    return FileMusic;
  }
  if (kind === 'text' || mediaType === 'application/pdf') {
    return FileText;
  }
  return /zip|gzip|7z/.test(mediaType) ? FileArchive : File;
}
