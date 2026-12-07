// Everyone in the voice channel as cards, while no video is watched: their picture or
// initials, ringed while they speak, or their live camera; their name, "you" for the
// member; their microphone and speakers switches; and LIVE for a screen share, which
// watches it.

import type { VoiceState } from '@partycast/protocol';
import { type ReactNode, useEffect, useRef } from 'react';

import { useServices } from '../../app/services';
import { useI18n } from '../../i18n/context';
import { Avatar } from '../../shell/Avatar';
import { presenceOf } from '../../store/server-state';
import { inChannel } from '../../store/voice-state';
import { HeadphonesOffIcon, MicrophoneOffIcon } from '../../ui/voice-icons';
import { useVoiceView } from '../hooks';
import { videoKey } from '../videos';
import type { VoiceView } from '../voice-view';
import { WebGuestsMark } from '../watch-link/WebGuestsMark';
import { memberName, standalone, videoLabel } from './labels';
import type { ViewServer } from './VoiceView';
import { WatchVideoButton } from './WatchVideoButton';

export function ParticipantGrid({ server }: { server: ViewServer }) {
  const { t } = useI18n();
  const view = useVoiceView();
  const people = peopleIn(server, view);
  const channel = server.state.voiceChannels.find((c) => c.id === view.channel?.channelId);
  const columns = columnsFor(people.length);
  return (
    <ul
      className="voice-grid"
      data-columns={columns}
      aria-label={t('voice.view.people', { channel: channel?.name ?? '' })}
    >
      {people.map((person, index) => (
        <ParticipantCard
          key={person.memberId}
          person={person}
          server={server}
          start={centredStart(index, people.length, columns)}
        />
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
  const self: VoiceState = {
    // How many guests watch the member's own share, as the server announces it.
    ...pick(voice.get(me.id)),
    memberId: me.id,
    channelId,
    selfMute: selfMute || selfDeaf || view.listenOnly,
    selfDeaf,
    video: camera.state === 'on',
    screen: share.state === 'on',
  };
  return [self, ...people];
}

/** The count of guests in `state`, if it has one. */
function pick(state: VoiceState | undefined): Pick<VoiceState, 'webGuests'> {
  return state?.webGuests === undefined ? {} : { webGuests: state.webGuests };
}

/** Columns for `count` cards: one, two up to four, then wider as more join. */
export function columnsFor(count: number): number {
  if (count <= 1) {
    return 1;
  }
  return count <= 4 ? 2 : count <= 9 ? 3 : count <= 16 ? 4 : 5;
}

/**
 * The half column the first card of an incomplete last row starts on, so that row is
 * centred: each card spans two of the grid's half columns (voice-view.css). Undefined for
 * every other card, which flows as it would.
 */
export function centredStart(index: number, count: number, columns: number): number | undefined {
  const rest = count % columns;
  return rest > 0 && index === count - rest ? columns - rest + 1 : undefined;
}

interface CardProps {
  readonly person: VoiceState;
  readonly server: ViewServer;
  /** Where the card starts, when it leads a last row that is centred. */
  readonly start: number | undefined;
}

function ParticipantCard({ person, server, start }: CardProps) {
  const { t } = useI18n();
  const view = useVoiceView();
  const { state } = server;
  const name = memberName(t, state, person.memberId);
  const me = person.memberId === state.me?.id;
  const speaking = view.speaking.has(person.memberId);
  const camera = me ? view.camera.state === 'on' : view.watch.available.has(cameraKey(person));
  return (
    <li
      className="voice-card"
      data-speaking={speaking}
      data-voice-card={person.memberId}
      style={start === undefined ? undefined : { gridColumnStart: start }}
    >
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
      <WebGuestsMark count={person.webGuests} className="voice-card__web" />
      <CardLabel person={person} name={name} flags={{ me, speaking }} />
    </li>
  );
}

const cameraKey = (person: VoiceState) => videoKey('camera', person.memberId);

/** The LIVE badge on a card: watches the screen share. */
function CardLive(props: { server: ViewServer; memberId: number; name: string }) {
  const { t } = useI18n();
  const video = {
    key: videoKey('screen', props.memberId),
    label: videoLabel(t, 'screen', props.name),
  };
  return (
    <span className="voice-card__live">
      <WatchVideoButton origin={props.server.origin} video={video} />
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
      aria-label={standalone(person.label)}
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
        <CardSwitch text={t('voice.member.muted')} icon={<MicrophoneOffIcon />} />
      ) : null}
      {person.selfDeaf ? (
        <CardSwitch text={t('voice.member.deafened')} icon={<HeadphonesOffIcon />} />
      ) : null}
    </div>
  );
}

/** A switch on a card, as an icon with its words for screen readers. */
function CardSwitch({ text, icon }: { text: string; icon: ReactNode }) {
  return (
    <span className="voice-card__switch" title={text}>
      {icon}
      <span className="visually-hidden">{text}</span>
    </span>
  );
}
