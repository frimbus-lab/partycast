// "Invite to watch in a browser" (voice.md §8): before anything is created, what guests
// will receive and the switches that choose it; then the link to copy, who watches, and
// "Stop web watching". It can be closed and opened again while the link lives, and
// shows the same link. It also says how a link ended, or why one could not be created.

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { failureMessage } from '../../i18n/failures';
import type { Translate } from '../../i18n/types';
import { Button } from '../../ui/buttons';
import { Dialog, DialogButtons, DialogTitle } from '../../ui/Dialog';
import { ErrorNote } from '../../ui/fields';
import { useVoiceView } from '../hooks';
import { useWatchLink } from './hooks';
import { WatchChoices } from './WatchChoices';
import { LivePanel } from './WatchLinkLive';
import type { WatchFailure, WatchLinkState, WatchLinkView } from './watch-link-view';

export function WatchLinkDialog({ close }: { close: () => void }) {
  const { t } = useI18n();
  const watch = useWatchLink();
  const title = t('watchLink.title');
  return (
    <Dialog options={{ label: title, close, className: 'watch-link-dialog' }}>
      <DialogTitle>{title}</DialogTitle>
      {watch.link.state === 'live' ? (
        <LivePanel link={watch.link} choices={watch.choices} close={close} />
      ) : (
        <InvitePanel watch={watch} close={close} />
      )}
    </Dialog>
  );
}

/** What guests will receive, how the last link went if it ended, and Create link. */
function InvitePanel({ watch, close }: { watch: WatchLinkView; close: () => void }) {
  const { t } = useI18n();
  const view = useVoiceView();
  const creating = watch.link.state === 'creating';
  return (
    <>
      <LinkNote link={watch.link} />
      <p className="watch-link-dialog__intro">{t('watchLink.intro')}</p>
      <WatchChoices
        options={{
          share: view.share,
          choices: watch.choices,
          noMicrophone: view.listenOnly,
          live: false,
          disabled: creating,
        }}
      />
      <InviteButtons creating={creating} close={close} />
    </>
  );
}

/** Cancel, and Create link, which waits while the link is created. */
function InviteButtons({ creating, close }: { creating: boolean; close: () => void }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const create = () => {
    voice.watchLink.create().catch((error: unknown) => {
      console.error('Could not create the watch link', error);
    });
  };
  return (
    <DialogButtons>
      <Button variant="quiet" onClick={close}>
        {t('watchLink.cancel')}
      </Button>
      <Button variant="primary" disabled={creating} onClick={create}>
        {t(creating ? 'watchLink.creating' : 'watchLink.create')}
      </Button>
    </DialogButtons>
  );
}

/** How the last link ended, or why one could not be created; nothing otherwise. */
function LinkNote({ link }: { link: WatchLinkState }) {
  const { t } = useI18n();
  if (link.state === 'ended') {
    return (
      <p className="note watch-link-dialog__note" role="status">
        {t(`watchLink.ended.${link.end}`)} {t('watchLink.newAddress')}
      </p>
    );
  }
  if (link.state === 'failed') {
    return (
      <ErrorNote className="watch-link-dialog__note">{failureText(t, link.failure)}</ErrorNote>
    );
  }
  return null;
}

/** Why the link could not be created, in words. */
export function failureText(t: Translate, failure: WatchFailure): string {
  if (failure === 'unreachable') {
    return t('watchLink.failed.unreachable');
  }
  const { reason } = failure.refused;
  if (reason === 'feature_disabled' || reason === 'forbidden' || reason === 'not_sharing') {
    return t(`watchLink.failed.${reason}`);
  }
  return t('watchLink.failed.refused', { reason: failureMessage(t, failure.refused) });
}
