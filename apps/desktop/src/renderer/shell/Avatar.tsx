// A member's chip: their picture, or their initials when they have none (or it has not
// loaded), and a light for their presence (online, idle, offline) where it tells
// something. In a voice channel everyone is online, so the rows there leave it out.

import type { PresenceStatus } from '@partycast/protocol';

import { usePicture } from '../profile/usePicture';
import { initials } from './initials';

export interface AvatarProps {
  readonly name: string;
  /** The light; without one, the chip alone. */
  readonly presence?: PresenceStatus | undefined;
  /** The digest of the member's picture on this server. */
  readonly picture?: string | undefined;
  /** 24px, for dense rows such as who is in a voice channel; 32px otherwise. */
  readonly size?: 'small';
}

export function Avatar({ name, presence, picture, size }: AvatarProps) {
  const url = usePicture(picture);
  const chip = size === 'small' ? 'chip chip--small' : 'chip';
  return (
    <span className="avatar" aria-hidden="true">
      {url ? (
        <img className={`${chip} chip--picture`} src={url} alt="" draggable={false} />
      ) : (
        <span className={chip}>{initials(name)}</span>
      )}
      {presence ? <span className={`avatar__presence avatar__presence--${presence}`} /> : null}
    </span>
  );
}
