// One channel's files waiting to be sent, as values (ADR 0025): each is checked against
// the server's limits, waits for the connection, uploads with progress, and ends up an
// `Attachment` to send or a problem to explain. `uploads.ts` runs the uploads.

import type { Attachment } from '@partycast/protocol';

import type { ServerFailure } from '../../../shared/servers';
import type { UploadProblem } from './limits';

export interface Upload {
  /** Local only; never sent. */
  readonly localId: string;
  /** Sanitized, for display. */
  readonly name: string;
  readonly size: number;
  /** `waiting` for the connection, `uploading`, `done` and ready to send, or `failed`. */
  readonly state: 'waiting' | 'uploading' | 'done' | 'failed';
  /** Bytes sent so far. */
  readonly sent: number;
  /** What the server stored, once done. */
  readonly attachment?: Attachment;
  readonly problem?: UploadProblem;
  /** A thumbnail of an image the client checked, as an object URL. */
  readonly preview?: string;
}

/** Failures the person can do nothing about but wait or retry. */
const TRANSIENT = new Set(['unreachable', 'server_down', 'busy', 'rate_limited']);

const PROBLEMS: Readonly<Record<string, UploadProblem>> = {
  file_too_large: 'tooLarge',
  storage_full: 'storageFull',
  feature_disabled: 'notAllowed',
  too_many_uploads: 'tooManyPending',
  bad_request: 'empty',
};

/** The problem a failed upload shows. */
export function problemOf(failure: ServerFailure): UploadProblem {
  if (TRANSIENT.has(failure.reason)) {
    return 'network';
  }
  return PROBLEMS[failure.reason] ?? 'other';
}

/** Whether retrying the same file might work. */
export function isRetriable(upload: Upload): boolean {
  return upload.state === 'failed' && (upload.problem === 'network' || upload.problem === 'other');
}

/** What the composer may do with a channel's files. */
export type Readiness = 'none' | 'ready' | 'uploading' | 'blocked';

export function readiness(uploads: readonly Upload[]): Readiness {
  if (uploads.length === 0) {
    return 'none';
  }
  if (uploads.some((upload) => upload.state === 'failed')) {
    return 'blocked';
  }
  return uploads.every((upload) => upload.state === 'done') ? 'ready' : 'uploading';
}

export function changed(
  uploads: readonly Upload[],
  localId: string,
  change: (upload: Upload) => Upload,
): readonly Upload[] {
  return uploads.map((upload) => (upload.localId === localId ? change(upload) : upload));
}
