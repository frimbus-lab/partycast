// The app's header where the system title bar was (ADR 0011): the window is dragged by
// it, and its controls are not draggable. The native window buttons are drawn over its
// end on Windows and Linux (titleBarOverlay), and the traffic lights at its start on
// macOS, so it leaves room for both. While the User Settings are open (a modal view),
// its controls are inert, so Tab stays in the settings; the window still drags by it.
// Stopping a screen share or the camera is the one exception: it stays reachable. A
// waiting update shows here too (ADR 0014).

import { useI18n } from '../i18n/context';
import { KeyboardIcon } from '../ui/icons';
import { Tooltip } from '../ui/Tooltip';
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
      <Tooltip content={shortcuts} side="bottom">
        <button
          type="button"
          inert={inert}
          className="title-bar__button"
          aria-label={shortcuts}
          onClick={() => overlays.open({ kind: 'sheet' })}
        >
          <KeyboardIcon />
        </button>
      </Tooltip>
    </header>
  );
}
