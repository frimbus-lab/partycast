// Names in the voice view and beside it: a member by their nickname, and a video by whose
// and what it is.

import type { Translate } from '../../i18n/types';
import type { ServerState } from '../../store/server-state';
import { parseVideoKey, type VideoKind } from '../videos';

/** A member's nickname, or "someone" for one the server has not listed. */
export function memberName(t: Translate, state: ServerState, memberId: number): string {
  return state.members.get(memberId)?.nickname ?? t('admin.someone');
}

/** "Ana's screen", "Ana's camera": a video by whose and what it is. */
export function videoLabel(t: Translate, kind: VideoKind, name: string): string {
  return t(`voice.watch.video.${kind}`, { name });
}

/** The label of the video `key` names. */
export function labelOfKey(t: Translate, state: ServerState, key: string): string {
  const { kind, memberId } = parseVideoKey(key);
  return videoLabel(t, kind, memberName(t, state, memberId));
}
