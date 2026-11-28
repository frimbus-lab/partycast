// A PNG held in memory as a URL an <img> can show: created for the bytes, revoked when
// they change or the view goes, and never shown after.

import { useEffect, useState } from 'react';

import { pngBlob } from './api';

export function usePngUrl(png: Uint8Array | undefined): string | undefined {
  const [shown, setShown] = useState<{ png: Uint8Array; url: string }>();
  useEffect(() => {
    if (!png) {
      return;
    }
    const url = URL.createObjectURL(pngBlob(png));
    setShown({ png, url });
    return () => URL.revokeObjectURL(url);
  }, [png]);
  return shown && shown.png === png ? shown.url : undefined;
}
