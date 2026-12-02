// Dropping files anywhere on a channel attaches them to the message being written, on a
// server that takes files. While files are dragged over, the channel shows where they go.
// A drop of files is always taken here, so Chromium never tries to open the file itself.
// Every element under the pointer fires its own enter and leave, so the hint stays while
// more have been entered than left.

import { type DragEvent, useRef, useState } from 'react';

import type { UploadsModel } from './useUploads';

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

export interface FileDrop {
  /** Files are being dragged over, and the server takes them. */
  readonly over: boolean;
  readonly handlers: {
    onDragEnter(event: DragEvent): void;
    onDragOver(event: DragEvent): void;
    onDragLeave(event: DragEvent): void;
    onDrop(event: DragEvent): void;
  };
}

export function useFileDrop(uploads: UploadsModel): FileDrop {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const takes = uploads.limits !== undefined;
  const handlers = {
    onDragEnter(event: DragEvent) {
      if (carriesFiles(event)) {
        depth.current += 1;
        setOver(takes);
      }
    },
    onDragOver(event: DragEvent) {
      if (carriesFiles(event)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = takes ? 'copy' : 'none';
      }
    },
    onDragLeave(event: DragEvent) {
      if (carriesFiles(event)) {
        depth.current = Math.max(0, depth.current - 1);
        setOver(takes && depth.current > 0);
      }
    },
    onDrop(event: DragEvent) {
      if (!carriesFiles(event)) {
        return;
      }
      event.preventDefault();
      depth.current = 0;
      setOver(false);
      const files = [...event.dataTransfer.files];
      if (takes && files.length > 0) {
        uploads.add(files);
      }
    },
  };
  return { over, handlers };
}
