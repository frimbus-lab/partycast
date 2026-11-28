// The app's header where the system title bar was (ADR 0011): the window is dragged by
// it, and its controls are not draggable. The native window buttons are drawn over its
// end on Windows and Linux (titleBarOverlay), and the traffic lights at its start on
// macOS, so it leaves room for both. While the User Settings are open (a modal view),
// its controls are inert, so Tab stays in the settings; the window still drags by it.
// Stopping a screen share or the camera is the one exception: it stays reachable. A
// waiting update shows here too (ADR 0014).

import { useI18n } from '../i18n/context';
import { TitleBarUpdate } from '../updates/TitleBarUpdate';
import { TitleBarMedia } from '../voice/TitleBarMedia';
import { useServices } from './services';

export function TitleBar({ mac, inert }: { mac: boolean; inert: boolean }) {
  const { t } = useI18n();
  const { overlays } = useServices();
  const shortcuts = t('titleBar.shortcuts');
  return (
    <header className={mac ? 'title-bar title-bar--mac' : 'title-bar'}>
      <span className="title-bar__name">{t('app.name')}</span>
      <TitleBarMedia />
      <TitleBarUpdate inert={inert} />
      <button
        type="button"
        inert={inert}
        className="title-bar__button"
        aria-label={shortcuts}
        title={shortcuts}
        onClick={() => overlays.open({ kind: 'sheet' })}
      >
        <KeyboardIcon />
      </button>
    </header>
  );
}

/** A keyboard: its outline, two rows of keys and a space bar. */
function KeyboardIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <rect x="1.5" y="3.5" width="13" height="9" rx="1.5" />
      <path d="M4.5 6.5h0M7 6.5h0M9.5 6.5h0M12 6.5h0M4.5 9.5h0M12 9.5h0M7 9.5h2.5" />
    </svg>
  );
}
