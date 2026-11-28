// The update in the title bar (ADR 0014): "Restart to update" once a release is
// downloaded, which restarts at a click; "Update available" otherwise, which opens the
// Updates settings. Nothing while there is nothing to do.

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { useUpdateStatus } from './background';

export function TitleBarUpdate({ inert }: { inert: boolean }) {
  const { t } = useI18n();
  const { updates, overlays } = useServices();
  const { phase } = useUpdateStatus(updates);
  if (phase !== 'ready' && phase !== 'available') {
    return null;
  }
  const ready = phase === 'ready';
  const act = () =>
    ready ? void updates.update() : overlays.open({ kind: 'settings', section: 'updates' });
  return (
    <button type="button" inert={inert} className="title-bar__update" onClick={act}>
      {t(ready ? 'updates.titleBar.restart' : 'updates.titleBar.available')}
    </button>
  );
}
