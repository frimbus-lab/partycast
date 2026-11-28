// What a voice token lets the member publish (voice.md §2): its `sources`, an open enum
// from the server, read defensively.

import type { MediaSource, VoiceToken } from '@partycast/protocol';

/** Whether the token's `sources` include `source`. */
export function mayPublish({ sources }: Pick<VoiceToken, 'sources'>, source: MediaSource): boolean {
  return Array.isArray(sources) && sources.includes(source);
}
