// The channel header's button that shows or hides the server's member list, with its
// shortcut in the tooltip. Outside a server (no panel), it is not there.

import { useI18n } from '../i18n/context';
import { isMac } from '../keyboard/shortcuts';
import { IconButton } from '../ui/buttons';
import { MembersIcon } from '../ui/icons';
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
    <IconButton
      ref={panel.toggleRef}
      small
      label={t('shell.members')}
      tip={`${label} (${mac ? '⌘' : 'Ctrl'}+U)`}
      side="bottom"
      aria-pressed={shown}
      aria-controls={shown ? 'members' : undefined}
      aria-keyshortcuts={mac ? 'Meta+U' : 'Control+U'}
      onClick={panel.toggle}
    >
      <MembersIcon />
    </IconButton>
  );
}
