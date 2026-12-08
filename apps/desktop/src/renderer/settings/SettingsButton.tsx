// The gear that opens the User Settings, in the member's panel and beside the screens
// outside a server.

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { IconButton } from '../ui/buttons';
import { GearIcon } from '../ui/icons';

export function SettingsButton() {
  const { t } = useI18n();
  const { overlays } = useServices();
  const label = t('settings.open');
  return (
    <IconButton label={label} onClick={() => overlays.openSettings()}>
      <GearIcon />
    </IconButton>
  );
}
