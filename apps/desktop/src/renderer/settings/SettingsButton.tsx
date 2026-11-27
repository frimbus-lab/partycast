// The gear that opens the User Settings, in the member's panel and beside the screens
// outside a server.

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';

export function SettingsButton() {
  const { t } = useI18n();
  const { overlays } = useServices();
  const label = t('settings.open');
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      onClick={() => overlays.openSettings()}
    >
      <GearIcon />
    </button>
  );
}

/** A cog: eight teeth around a hub, drawn in the button's text colour. */
function GearIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M10.3 2h3.4l.5 2.6c.6.2 1.2.5 1.7.9l2.5-.9 1.7 2.9-2 1.8c.1.6.1 1.2 0 1.8l2 1.8-1.7 2.9-2.5-.9c-.5.4-1.1.7-1.7.9l-.5 2.6h-3.4l-.5-2.6c-.6-.2-1.2-.5-1.7-.9l-2.5.9-1.7-2.9 2-1.8a6 6 0 0 1 0-1.8l-2-1.8 1.7-2.9 2.5.9c.5-.4 1.1-.7 1.7-.9zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"
        transform="translate(0 1)"
      />
    </svg>
  );
}
