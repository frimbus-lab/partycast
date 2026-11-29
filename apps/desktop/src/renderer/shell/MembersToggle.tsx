// The channel header's button that shows or hides the server's member list, with its
// shortcut in the tooltip. Outside a server (no panel), it is not there.

import { useI18n } from '../i18n/context';
import { isMac } from '../keyboard/shortcuts';
import { MembersIcon } from '../ui/icons';
import { Tooltip } from '../ui/Tooltip';
import { useMembersPanelContext } from './useMembersPanel';

export function MembersToggle() {
  const { t } = useI18n();
  const panel = useMembersPanelContext();
  if (!panel) {
    return null;
  }
  const shown = panel.view !== 'hidden';
  const label = t(shown ? 'shell.hideMembers' : 'shell.showMembers');
  const mac = isMac(navigator.platform);
  return (
    <Tooltip content={`${label} (${mac ? '⌘' : 'Ctrl'}+U)`} side="bottom">
      <button
        ref={panel.toggleRef}
        type="button"
        className="icon-button icon-button--small"
        aria-label={t('shell.members')}
        aria-pressed={shown}
        aria-controls={shown ? 'members' : undefined}
        aria-keyshortcuts={mac ? 'Meta+U' : 'Control+U'}
        onClick={panel.toggle}
      >
        <MembersIcon />
      </button>
    </Tooltip>
  );
}
