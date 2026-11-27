// A member's chip: their picture, or their initials when they have none (or it has not
// loaded), and a light for their presence (online, idle, offline).

import type { PresenceStatus } from '@partycast/protocol';

import { usePicture } from '../profile/usePicture';
import { initials } from './initials';

export interface AvatarProps {
  readonly name: string;
  readonly presence: PresenceStatus;
  /** The digest of the member's picture on this server. */
  readonly picture?: string | undefined;
}

export function Avatar({ name, presence, picture }: AvatarProps) {
  const url = usePicture(picture);
  return (
    <span className="avatar" aria-hidden="true">
      {url ? (
        <img className="chip chip--picture" src={url} alt="" draggable={false} />
      ) : (
        <span className="chip">{initials(name)}</span>
      )}
      <span className={`avatar__presence avatar__presence--${presence}`} />
    </span>
  );
}
