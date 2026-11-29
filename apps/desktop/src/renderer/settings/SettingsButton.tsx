// The gear that opens the User Settings, in the member's panel and beside the screens
// outside a server.

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { GearIcon } from '../ui/icons';
import { Tooltip } from '../ui/Tooltip';

export function SettingsButton() {
  const { t } = useI18n();
  const { overlays } = useServices();
  const label = t('settings.open');
  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="icon-button"
        aria-label={label}
        onClick={() => overlays.openSettings()}
      >
        <GearIcon size="lg" />
      </button>
    </Tooltip>
  );
}
