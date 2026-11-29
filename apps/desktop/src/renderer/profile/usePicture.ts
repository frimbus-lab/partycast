// A member's picture in the views: the server they are on comes from context, set by
// the server view, so every avatar on it can find its picture.

import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

import { useServices } from '../app/services';

/** The origin of the server whose members are shown. */
export const PictureOrigin = createContext<string | undefined>(undefined);

/**
 * The URL of the picture `digest` names, once loaded; `undefined` shows initials. A
 * picture let go to make room is loaded again while it is still shown.
 */
export function usePicture(digest: string | undefined): string | undefined {
  return usePictureAt(useContext(PictureOrigin), digest);
}

/** [`usePicture`] on the server at `origin`, such as a server's icon in the rail. */
export function usePictureAt(origin: string | undefined, digest: string | undefined) {
  const { pictures } = useServices();
  const url = useSyncExternalStore(pictures.subscribe, () =>
    origin && digest ? pictures.url(origin, digest) : undefined,
  );
  const loaded = url !== undefined;
  useEffect(() => {
    if (origin && digest) {
      if (loaded) {
        pictures.touch(origin, digest);
      } else {
        pictures.load(origin, digest);
      }
    }
  }, [pictures, origin, digest, loaded]);
  return url;
}
