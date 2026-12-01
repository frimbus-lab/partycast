// English messages for files sent with messages (ADR 0025). Kept apart from en.ts so the
// catalog stays small; en.ts mounts it as `attachments`. Problems follow principle 5:
// what happened, then what to do.

export const attachmentsEn = {
  attach: 'Attach files',
  pending: 'Files to send',
  remove: 'Remove {name}',
  retry: 'Retry {name}',
  waiting: 'Waiting for the connection',
  uploading: 'Uploading, {percent}%',
  ready: 'Ready to send',
  dropHere: 'Drop files to attach them',
  stillUploading: 'Wait for the files to finish uploading, then send.',
  notUploaded: 'Remove the files that could not be uploaded, or retry them, then send.',
  problem: {
    tooLarge: 'Larger than this server accepts ({limit}).',
    empty: 'This file is empty.',
    tooMany: {
      one: 'A message on this server carries at most {count} file.',
      other: 'A message on this server carries at most {count} files.',
    },
    storageFull: 'The server has no room for more files. Ask its host to make room.',
    notAllowed: 'This server does not take files. Ask its host to turn them on.',
    tooManyPending: 'Too many files are waiting to be sent. Send or remove some first.',
    network: 'Could not reach the server. It uploads when the connection is back.',
    refused: 'The server did not take this file. Retry, or ask the host.',
  },
  image: 'Image: {name}',
  open: 'Open {name}',
  close: 'Close',
  save: 'Save {name}',
  saveLabel: 'Save',
  saved: 'Saved {name}.',
  saveFailed: 'Could not save {name}: {reason}',
  announceAdded: {
    one: '{count} file attached.',
    other: '{count} files attached.',
  },
  announceUploaded: '{name} is uploaded.',
  announceFailed: '{name} was not uploaded.',
  announceRemoved: '{name} removed.',
  inMessage: {
    one: '{count} file',
    other: '{count} files',
  },
} as const;
