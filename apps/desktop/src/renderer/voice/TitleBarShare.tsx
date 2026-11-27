// "Sharing your screen" with Stop, in the title bar while a share is on: everywhere in
// the app, User Settings and the join screens included, a live capture can be seen and
// ended (ADR 0008).

import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import { useVoiceView } from './hooks';

export function TitleBarShare() {
  const { t } = useI18n();
  const { voice } = useServices();
  const { state } = useVoiceView().share;
  if (state === 'off') {
    return null;
  }
  const stop = () => {
    voice.stopSharing().catch((error: unknown) => console.error('Could not stop sharing', error));
  };
  return (
    <div className="title-bar__share">
      <span className="title-bar__share-text">
        {t(state === 'starting' ? 'voice.share.starting' : 'voice.share.titleBar')}
      </span>
      <button type="button" className="title-bar__stop" onClick={stop}>
        {t('voice.share.stop')}
      </button>
    </div>
  );
}
