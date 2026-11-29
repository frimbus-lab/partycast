// The videos live in the channel that the member does not watch, beside the streams, so
// one more can be added without leaving them (ADR 0018: nothing is added by itself).

import { useI18n } from '../../i18n/context';
import { useVoiceView } from '../hooks';
import { parseVideoKey } from '../videos';
import { labelOfKey } from './labels';
import { useWatchToggle } from './useWatch';
import type { ViewServer } from './VoiceView';
import { WatchVideoButton } from './WatchVideoButton';

export function AlsoLive({ server }: { server: ViewServer }) {
  const { t } = useI18n();
  const { available, watching } = useVoiceView().watch;
  const others = [...available].filter((key) => !watching.includes(key)).sort(byMember);
  if (others.length === 0) {
    return null;
  }
  return (
    <div className="also-live">
      <span className="also-live__title">{t('voice.view.alsoLive')}</span>
      <ul className="also-live__list">
        {others.map((key) => (
          <li key={key}>
            <AlsoLiveVideo server={server} videoKey={key} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function AlsoLiveVideo({ server, videoKey }: { server: ViewServer; videoKey: string }) {
  const { t } = useI18n();
  const watch = useWatchToggle(server.origin, videoKey);
  const label = labelOfKey(t, server.state, videoKey);
  return (
    <WatchVideoButton video={{ label, kind: parseVideoKey(videoKey).kind }} watch={watch}>
      {label}
    </WatchVideoButton>
  );
}

const byMember = (a: string, b: string) => parseVideoKey(a).memberId - parseVideoKey(b).memberId;
