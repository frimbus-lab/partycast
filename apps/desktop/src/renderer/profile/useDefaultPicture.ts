// The default picture as a URL the views can show, loaded from the main process again
// whenever the settings name another one. A URL is revoked once its picture is replaced
// or the view goes, and never shown after.

import { useEffect, useState } from 'react';

import { useServices } from '../app/services';
import { pngBlob } from './api';

export function useDefaultPicture(digest: string | null): string | undefined {
  const { bridge } = useServices();
  const [shown, setShown] = useState<{ digest: string; url: string }>();
  useEffect(() => {
    if (digest === null) {
      return;
    }
    let live = true;
    let created: string | undefined;
    bridge.profile.picture().then(
      (png) => {
        if (live && png) {
          created = URL.createObjectURL(pngBlob(png));
          setShown({ digest, url: created });
        }
      },
      (error: unknown) => console.error('Could not load the default picture', error),
    );
    return () => {
      live = false;
      if (created) {
        URL.revokeObjectURL(created);
        const revoked = created;
        setShown((current) => (current?.url === revoked ? undefined : current));
      }
    };
  }, [bridge, digest]);
  return shown?.digest === digest ? shown.url : undefined;
}
