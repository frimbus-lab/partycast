// Leaving a server, or forgetting one this device can no longer use: the main process
// asks the person natively, does it, and the app's list of servers reloads. A refusal
// other than the person's own Cancel is told; nothing is forgotten then.

import { useState } from 'react';

import type { Result } from '../../shared/servers';
import { useServerList } from '../app/server-list';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { useI18n } from '../i18n/context';
import { type Failure, failureMessage } from '../i18n/failures';

export type ServerExit = 'leave' | 'forget';

export function useServerExit(origin: string, exit: ServerExit) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const list = useServerList();
  const [failure, setFailure] = useState<Failure>();
  const [pending, setPending] = useState(false);
  const run = async () => {
    setFailure(undefined);
    setPending(true);
    const call: Promise<Result<null>> =
      exit === 'leave' ? bridge.servers.leave(origin) : bridge.servers.forget(origin);
    const result = await settle(call, `${exit} the server`);
    setPending(false);
    if (result.ok) {
      await list.forgotten();
    } else if (result.reason !== 'cancelled') {
      setFailure(result);
    }
  };
  const key = exit === 'leave' ? 'shell.leaveFailed' : 'shell.forgetFailed';
  return {
    run: () => void run().catch((error: unknown) => console.error(`Could not ${exit}`, error)),
    pending,
    notice: failure && t(key, { reason: failureMessage(t, failure) }),
    dismiss: () => setFailure(undefined),
  };
}
