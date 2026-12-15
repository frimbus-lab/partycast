// Leaving a server, or forgetting one this device can no longer use: the main process
// asks the person natively, does it, and the app's list of servers reloads. A refusal
// other than the person's own Cancel is told; nothing is forgotten then.

import type { Result } from '../../shared/servers';
import { useServerList } from '../app/server-list';
import { useServices } from '../app/services';
import { settle } from '../app/settle';
import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';

export type ServerExit = 'leave' | 'forget';

export function useServerExit(origin: string, exit: ServerExit) {
  const { t } = useI18n();
  const { bridge } = useServices();
  const list = useServerList();
  const request = useRequest();
  const call = (): Promise<Result<null>> =>
    exit === 'leave' ? bridge.servers.leave(origin) : bridge.servers.forget(origin);
  const reload = () =>
    void list.forgotten().catch((error: unknown) => console.error(`Could not ${exit}`, error));
  // The person's own Cancel is not a failure to tell.
  const failure = request.failure?.reason === 'cancelled' ? undefined : request.failure;
  const key = exit === 'leave' ? 'shell.leaveFailed' : 'shell.forgetFailed';
  return {
    run: () => request.run(() => settle(call(), `${exit} the server`), reload),
    pending: request.pending,
    notice: failure && t(key, { reason: failureMessage(t, failure) }),
    dismiss: request.reset,
  };
}
