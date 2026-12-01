// How this device's identity is stored, as the main process reports it once: protected by
// the system keyring, unencrypted without one, or not loaded at all.

import { useEffect, useState } from 'react';

import type { IdentityStatus } from '../../shared/api';
import { useServices } from './services';

export type IdentityLoad =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: IdentityStatus }
  | { readonly state: 'failed' };

export function useIdentityStatus(): IdentityLoad {
  const { bridge } = useServices();
  const [identity, setIdentity] = useState<IdentityLoad>({ state: 'loading' });
  useEffect(() => {
    bridge.identity.status().then(
      (value) => setIdentity({ state: 'ready', value }),
      () => setIdentity({ state: 'failed' }),
    );
  }, [bridge]);
  return identity;
}
