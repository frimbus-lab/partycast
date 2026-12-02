// Files in the test community (ADR 0025), fixed for the visual scenarios: #clips holds a
// photo and a file, and a community started with `attachments` takes uploads. The
// photo is `fixtures/pictures/alpha.png`; uploads are stored by name, in memory.

import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { picturePath } from './support';
import { type Route, reply } from './test-server';

/** 2026-01-15, 18:00 UTC. */
const EVENING = 1_768_500_000;

const PHOTO = readFileSync(picturePath('alpha.png'));

export const CLIPS_ATTACHMENTS = {
  photo: {
    id: 1,
    name: 'highlight.png',
    mediaType: 'image/png',
    size: PHOTO.length,
    width: 64,
    height: 48,
  },
  notes: { id: 2, name: 'game-night-rules.pdf', mediaType: 'application/pdf', size: 248_320 },
} as const;

/** #clips: a photo with a line of text, then a file on its own. */
export const CLIPS_MESSAGES = [
  {
    id: 11,
    channelId: 3,
    authorId: 2,
    content: 'Last night’s best moment',
    createdAt: EVENING,
    attachments: [CLIPS_ATTACHMENTS.photo],
  },
  {
    id: 12,
    channelId: 3,
    authorId: 4,
    content: '',
    createdAt: EVENING + 120,
    attachments: [CLIPS_ATTACHMENTS.notes],
  },
];

/** What `GET /server` reports on a community that takes files. */
export const LIMITS = { maxFileSize: 1024 * 1024, maxFilesPerMessage: 10 };

/** `GET /attachments/{id}` and `POST /channels/{id}/attachments?name=…`. */
export function matchAttachmentRoute(url: URL, method: string): Route | undefined {
  if (method === 'GET' && /^\/api\/v1\/attachments\/1$/.test(url.pathname)) {
    return (_url, _request, response) => image(response);
  }
  if (method === 'POST' && /^\/api\/v1\/channels\/\d+\/attachments$/.test(url.pathname)) {
    return upload;
  }
  return undefined;
}

function image(response: ServerResponse): void {
  response.writeHead(200, {
    'content-type': 'image/png',
    'content-length': PHOTO.length,
    'access-control-allow-origin': '*',
  });
  response.end(PHOTO);
}

let uploads = 100;

/** Stores nothing: answers as the server would, typed by the name, for the screenshots. */
async function upload(url: URL, request: IncomingMessage, response: ServerResponse) {
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
  }
  uploads += 1;
  const name = url.searchParams.get('name') ?? 'file';
  const picture = name.endsWith('.png');
  reply(response, 201, {
    id: uploads,
    name,
    mediaType: picture ? 'image/png' : 'text/plain',
    size,
    ...(picture ? { width: 64, height: 48 } : {}),
  });
}
