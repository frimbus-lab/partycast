// What the composer checks before uploading (chat.md §10): the server's limits, as
// `GET /server` reports them, and sizes in the reader's units. The server checks again.

import type { AttachmentLimits } from '@partycast/protocol';

/** Why a file cannot go, as the composer explains it (Principle 5). */
export type UploadProblem =
  | 'tooLarge'
  | 'empty'
  | 'tooMany'
  | 'storageFull'
  | 'notAllowed'
  | 'tooManyPending'
  | 'network'
  | 'other';

/** Whether the server takes files at all: it reports limits that allow some. */
export function takesFiles(limits: AttachmentLimits | undefined): limits is AttachmentLimits {
  return limits !== undefined && limits.maxFileSize > 0;
}

/** Why a file of `size` bytes cannot be uploaded, if it cannot. */
export function fileProblem(
  size: number,
  limits: AttachmentLimits | undefined,
): UploadProblem | undefined {
  if (!takesFiles(limits)) {
    return 'notAllowed';
  }
  if (size === 0) {
    return 'empty';
  }
  return size > limits.maxFileSize ? 'tooLarge' : undefined;
}

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

/** `bytes` as the reader writes sizes: "512 bytes", "1.5 MB". */
export function formatSize(bytes: number, locale: string): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: UNITS[unit],
    unitDisplay: unit === 0 ? 'long' : 'short',
    maximumFractionDigits: unit === 0 || value >= 100 ? 0 : 1,
  }).format(value);
}
