// A server's icon (chat.md §8), or the initials of its name while it has none or the
// picture has not loaded. Decorative: the server's name is always written beside it or
// in its label.

import { useSyncExternalStore } from 'react';

import { usePictureAt } from '../profile/usePicture';
import type { ServerConnection } from '../store/server-connection';
import { initials } from './initials';

export interface ServerIconProps {
  readonly origin: string;
  readonly name: string;
  /** The icon's digest; absent shows initials. */
  readonly icon: string | undefined;
  readonly className: string;
}

export function ServerIcon({ origin, name, icon, className }: ServerIconProps) {
  const url = usePictureAt(origin, icon);
  return url ? (
    <img className={`${className} server-icon`} src={url} alt="" draggable={false} />
  ) : (
    <span className={className} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

/** The icon the connection's server shows now. */
export function useServerIcon(connection: ServerConnection | undefined): string | undefined {
  return useSyncExternalStore(
    (listener) => connection?.subscribe(listener) ?? (() => undefined),
    () => connection?.getState().server.icon,
  );
}
