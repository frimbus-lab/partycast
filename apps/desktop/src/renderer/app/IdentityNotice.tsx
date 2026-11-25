// Warns when the device seed has no OS keystore protection, or could not be read.

import { useEffect, useState } from 'react';

import type { IdentityStatus } from '../../shared/api';
import { useI18n } from '../i18n/context';
import { useServices } from './services';

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: IdentityStatus }
  | { readonly state: 'failed' };

export function IdentityNotice() {
  const { t } = useI18n();
  const { bridge } = useServices();
  const [identity, setIdentity] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    bridge.identity.status().then(
      (value) => setIdentity({ state: 'ready', value }),
      () => setIdentity({ state: 'failed' }),
    );
  }, [bridge]);

  if (identity.state === 'ready' && identity.value.protection === 'os') {
    return null;
  }
  if (identity.state === 'loading') {
    return null;
  }
  return (
    <p className="banner" role="alert">
      {identity.state === 'failed' ? t('identity.failed') : t('identity.unprotected')}
    </p>
  );
}
