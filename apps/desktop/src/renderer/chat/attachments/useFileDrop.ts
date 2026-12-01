// Dropping files anywhere on a channel attaches them to the message being written, on a
// server that takes files. While files are dragged over, the channel shows where they go.
// A drop of files is always taken here, so Chromium never tries to open the file itself.

import { type DragEvent, useState } from 'react';

import type { UploadsModel } from './useUploads';

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

export interface FileDrop {
  /** Files are being dragged over, and the server takes them. */
  readonly over: boolean;
  readonly handlers: {
    onDragOver(event: DragEvent): void;
    onDragLeave(event: DragEvent): void;
    onDrop(event: DragEvent): void;
  };
}

export function useFileDrop(uploads: UploadsModel): FileDrop {
  const [over, setOver] = useState(false);
  const takes = uploads.limits !== undefined;
  const handlers = {
    onDragOver(event: DragEvent) {
      if (carriesFiles(event)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = takes ? 'copy' : 'none';
        setOver(takes);
      }
    },
    onDragLeave(event: DragEvent) {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
        setOver(false);
      }
    },
    onDrop(event: DragEvent) {
      if (!carriesFiles(event)) {
        return;
      }
      event.preventDefault();
      setOver(false);
      const files = [...event.dataTransfer.files];
      if (takes && files.length > 0) {
        uploads.add(files);
      }
    },
  };
  return { over, handlers };
}
