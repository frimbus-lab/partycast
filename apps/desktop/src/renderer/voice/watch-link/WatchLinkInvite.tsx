// In the sharing note, on a server that offers watch links: "Invite to watch in a
// browser", or, while the link lives, how many watch, each opening the invitation; and,
// when a link ended without the member stopping it, why.

import { useState } from 'react';
import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { Button } from '../../ui/buttons';
import type { VoiceView } from '../voice-view';
import { useOffersWatchLinks, useWatchLink, useWebGuests } from './hooks';
import { WatchLinkDialog } from './WatchLinkDialog';
import type { WatchLinkState } from './watch-link-view';

export function WatchLinkInvite({ view }: { view: VoiceView }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const offered = useOffersWatchLinks(view);
  const { link } = useWatchLink();
  const guests = useWebGuests(view);
  const [open, setOpen] = useState(false);
  if (!offered && link.state !== 'live') {
    return null;
  }
  const label =
    link.state === 'live'
      ? t('watchLink.live', { count: guests, max: link.maxGuests })
      : t('watchLink.invite');
  const close = () => {
    setOpen(false);
    voice.watchLink.dismiss();
  };
  return (
    <>
      <Button
        small
        className="watch-link__open"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <EndedNote link={link} />
      {open ? <WatchLinkDialog close={close} /> : null}
    </>
  );
}

/** Why the link ended, when the member did not stop it; nothing otherwise. */
function EndedNote({ link }: { link: WatchLinkState }) {
  const { t } = useI18n();
  if (link.state !== 'ended' || link.end === 'stopped') {
    return null;
  }
  return (
    <p className="note note--warning watch-link__ended" role="status">
      {t(`watchLink.ended.${link.end}`)}
    </p>
  );
}
