// Everyone in the voice channel as cards, while no video is watched: their picture or
// initials, ringed while they speak, or their live camera; their name, "you" for the
// member; their microphone and speakers switches; and LIVE for a screen share, which
// watches it.

import type { VoiceState } from '@partycast/protocol';
import { useEffect, useRef } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { Avatar } from '../../shell/Avatar';
import { presenceOf } from '../../store/server-state';
import { inChannel } from '../../store/voice-state';
import { HeadphonesOffIcon, MicrophoneOffIcon } from '../../ui/voice-icons';
import { useVoiceView } from '../hooks';
import { videoKey } from '../videos';
import type { VoiceView } from '../voice-view';
import { memberName, videoLabel } from './labels';
import { useWatchToggle } from './useWatch';
import type { ViewServer } from './VoiceView';
import { WatchVideoButton } from './WatchVideoButton';

export function ParticipantGrid({ server }: { server: ViewServer }) {
  const { t } = useI18n();
  const view = useVoiceView();
  const people = peopleIn(server, view);
  const channel = server.state.voiceChannels.find((c) => c.id === view.channel?.channelId);
  return (
    <ul
      className="voice-grid"
      data-columns={columnsFor(people.length)}
      aria-label={t('voice.view.people', { channel: channel?.name ?? '' })}
    >
      {people.map((person) => (
        <ParticipantCard key={person.memberId} person={person} server={server} />
      ))}
    </ul>
  );
}

/**
 * Who is in the channel, as the server says; the member themselves from the start, with
 * their own switches, before the server has heard from LiveKit that they joined.
 */
function peopleIn(server: ViewServer, view: VoiceView): VoiceState[] {
  const { me, voice } = server.state;
  const channelId = view.channel?.channelId ?? 0;
  const people = inChannel(voice, channelId).filter((person) => person.memberId !== me?.id);
  if (!me) {
    return people;
  }
  const { selfMute, selfDeaf, camera, share } = view;
  const self = {
    memberId: me.id,
    channelId,
    selfMute: selfMute || selfDeaf || view.listenOnly,
    selfDeaf,
    video: camera.state === 'on',
    screen: share.state === 'on',
  };
  return [self, ...people];
}

/** Columns for `count` cards: one, two up to four, then wider as more join. */
export function columnsFor(count: number): number {
  if (count <= 1) {
    return 1;
  }
  return count <= 4 ? 2 : count <= 9 ? 3 : count <= 16 ? 4 : 5;
}

function ParticipantCard({ person, server }: { person: VoiceState; server: ViewServer }) {
  const { t } = useI18n();
  const view = useVoiceView();
  const { state } = server;
  const name = memberName(t, state, person.memberId);
  const me = person.memberId === state.me?.id;
  const speaking = view.speaking.has(person.memberId);
  const camera = me ? view.camera.state === 'on' : view.watch.available.has(cameraKey(person));
  return (
    <li className="voice-card" data-speaking={speaking} data-voice-card={person.memberId}>
      {camera ? (
        <CardCamera person={{ key: cameraKey(person), me, label: videoLabel(t, 'camera', name) }} />
      ) : (
        <span className="voice-card__avatar">
          <Avatar
            name={name}
            presence={presenceOf(state, person.memberId)}
            picture={state.members.get(person.memberId)?.avatar}
          />
        </span>
      )}
      {!me && view.watch.available.has(videoKey('screen', person.memberId)) ? (
        <CardLive server={server} memberId={person.memberId} name={name} />
      ) : null}
      <CardLabel person={person} name={name} flags={{ me, speaking }} />
    </li>
  );
}

const cameraKey = (person: VoiceState) => videoKey('camera', person.memberId);

/** The LIVE badge on a card: watches the screen share. */
function CardLive(props: { server: ViewServer; memberId: number; name: string }) {
  const { t } = useI18n();
  const key = videoKey('screen', props.memberId);
  const watch = useWatchToggle(props.server.origin, key);
  const video = { label: videoLabel(t, 'screen', props.name), kind: 'screen' as const };
  return (
    <span className="voice-card__live">
      <WatchVideoButton video={video} watch={watch} />
    </span>
  );
}

/** A camera in a card: someone else's, subscribed while shown, or the member's own preview. */
function CardCamera({ person }: { person: { key: string; me: boolean; label: string } }) {
  const { voice } = useServices();
  const video = useRef<HTMLVideoElement>(null);
  const { key, me } = person;
  useEffect(() => {
    const element = video.current;
    if (!element) {
      return undefined;
    }
    return me ? voice.preview('camera', element) : voice.videos.show(key, element);
  }, [voice, key, me]);
  return (
    <video
      ref={video}
      className={`voice-card__video${me ? ' voice-card__video--mirrored' : ''}`}
      autoPlay
      playsInline
      muted
      aria-label={person.label}
    />
  );
}

interface LabelFlags {
  readonly me: boolean;
  readonly speaking: boolean;
}

/** "Ana · you", whether they speak, and their switches. */
function CardLabel({
  person,
  name,
  flags,
}: {
  person: VoiceState;
  name: string;
  flags: LabelFlags;
}) {
  const { t } = useI18n();
  return (
    <div className="voice-card__label">
      <span className="voice-card__name">
        {name}
        {flags.me ? <span className="voice-card__you"> · {t('voice.view.you')}</span> : null}
        {flags.speaking ? (
          <span className="visually-hidden">, {t('voice.view.speaking')}</span>
        ) : null}
      </span>
      {person.selfMute && !person.selfDeaf ? (
        <span className="voice-card__switch" title={t('voice.member.muted')}>
          <MicrophoneOffIcon />
          <span className="visually-hidden">{t('voice.member.muted')}</span>
        </span>
      ) : null}
      {person.selfDeaf ? (
        <span className="voice-card__switch" title={t('voice.member.deafened')}>
          <HeadphonesOffIcon />
          <span className="visually-hidden">{t('voice.member.deafened')}</span>
        </span>
      ) : null}
    </div>
  );
}
