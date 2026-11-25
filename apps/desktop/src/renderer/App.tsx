import { useEffect, useState } from 'react';

import type { IdentityStatus } from '../shared/api';
import { StreamCheck } from './StreamCheck';

type Load<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed' };

export function App() {
  const [identity, setIdentity] = useState<Load<IdentityStatus>>({ state: 'loading' });

  useEffect(() => {
    window.partycast.identity.status().then(
      (value) => setIdentity({ state: 'ready', value }),
      () => setIdentity({ state: 'failed' }),
    );
  }, []);

  return (
    <main className="shell">
      <h1>PartyCast</h1>
      <p className="muted">Development preview</p>
      <IdentityNotice identity={identity} />
      <StreamCheck />
    </main>
  );
}

function IdentityNotice({ identity }: { identity: Load<IdentityStatus> }) {
  if (identity.state === 'loading') {
    return null;
  }
  if (identity.state === 'failed') {
    return <p role="alert">Your device identity could not be loaded.</p>;
  }
  if (identity.value.protection === 'none') {
    return (
      <p role="alert">
        No system keyring was found, so your identity is stored unencrypted on this device.
      </p>
    );
  }
  return <p className="muted">Your identity is protected by the system keyring.</p>;
}
