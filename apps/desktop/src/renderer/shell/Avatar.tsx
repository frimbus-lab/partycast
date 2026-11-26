// A member's chip: their initials and a light for their presence (online, idle, offline).

import type { PresenceStatus } from '@partycast/protocol';

import { initials } from './initials';

export function Avatar({ name, presence }: { name: string; presence: PresenceStatus }) {
  return (
    <span className="avatar" aria-hidden="true">
      <span className="chip">{initials(name)}</span>
      <span className={`avatar__presence avatar__presence--${presence}`} />
    </span>
  );
}
