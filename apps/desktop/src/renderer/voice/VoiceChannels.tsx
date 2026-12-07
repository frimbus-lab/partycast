// The server's voice channels in the sidebar, each with who is in it (voice.md §3): their
// microphone and speakers switches, LIVE while they share a screen and a camera while it
// is on, and who is speaking in the channel the member is in, where LIVE and the camera
// watch the video. Choosing a channel joins it and opens the voice view. Shown only when
// the server offers voice.

import type { Channel, VoiceState } from '@partycast/protocol';
import { type MouseEvent, type ReactNode, useId, useState } from 'react';

import { type Administration, channelAdminEntries } from '../admin/menu-entries';
import { canManageChannels } from '../admin/roles';
import { useServices } from '../app/services';
import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { Avatar } from '../shell/Avatar';
import { offersVoice } from '../store/server-offers';
import type { ServerState } from '../store/server-state';
import { inChannel } from '../store/voice-state';
import { PlusIcon } from '../ui/icons';
import { Menu, type MenuPlacement } from '../ui/Menu';
import { Tooltip } from '../ui/Tooltip';
import { CameraIcon, HeadphonesOffIcon, MicrophoneOffIcon, SpeakerIcon } from '../ui/voice-icons';
import { useVoiceView } from './hooks';
import { VolumeDialog } from './VolumeDialog';
import { VIDEO_KINDS, type VideoKind, videoKey } from './videos';
import { videoLabel } from './view/labels';
import { WatchVideoButton } from './view/WatchVideoButton';
import type { VoiceServer, VoiceView } from './voice-session';
import { WebGuestsMark } from './watch-link/WebGuestsMark';

/** What the voice channels need of their server: a connection voice can join through. */
export interface VoiceChannelsServer {
  readonly connection: VoiceServer;
  readonly state: ServerState;
}

export interface VoiceChannelsProps {
  readonly server: VoiceChannelsServer;
  readonly admin: Administration;
}

export function VoiceChannels({ server, admin }: VoiceChannelsProps) {
  const view = useVoiceView();
  const titleId = useId();
  const [volumeFor, setVolumeFor] = useState<number>();
  const menu = useVoiceChannelMenu(admin);
  if (!offersVoice(server.state)) {
    return null;
  }
  const context = { server, view, menu: menu.open, volume: setVolumeFor };
  return (
    <section className="voice-channels" aria-labelledby={titleId}>
      <VoiceHeading admin={admin} titleId={titleId} />
      <ul className="channels voice-channels__list">
        {server.state.voiceChannels.map((channel) => (
          <VoiceChannelItem key={channel.id} channel={channel} context={context} />
        ))}
      </ul>
      {menu.element}
      {volumeFor === undefined ? null : (
        <VolumeDialog server={server} memberId={volumeFor} close={() => setVolumeFor(undefined)} />
      )}
    </section>
  );
}

/** "Voice channels", with a button that creates one for those who may. */
function VoiceHeading({ admin, titleId }: { admin: Administration; titleId: string }) {
  const { t } = useI18n();
  const label = t('voice.create');
  return (
    <div className="channels-heading">
      <h2 id={titleId} className="section-title">
        {t('voice.channels')}
      </h2>
      {canManageChannels(admin.me) ? (
        <Tooltip content={label}>
          <button
            type="button"
            className="icon-button channels-heading__add"
            aria-label={label}
            onClick={() => admin.open({ kind: 'createChannel', voice: true })}
          >
            <PlusIcon />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

interface ItemContext {
  readonly server: VoiceChannelsServer;
  readonly view: VoiceView;
  readonly menu: (channel: Channel, at: MenuPlacement, opener: HTMLElement) => void;
  readonly volume: (memberId: number) => void;
}

function VoiceChannelItem({ channel, context }: { channel: Channel; context: ItemContext }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { connection, state } = context.server;
  const here = voice.isIn(connection.server.origin, channel.id);
  const people = inChannel(state.voice, channel.id);
  const { join, openMenu } = useChannelActions(channel, context);
  return (
    <li>
      <button
        type="button"
        className={`channel voice-channel${here ? ' voice-channel--here' : ''}`}
        aria-label={channelLabel(t, channel.name, here, people.length)}
        aria-current={here ? 'true' : undefined}
        data-voice-channel={channel.id}
        onClick={join}
        onContextMenu={openMenu}
      >
        <SpeakerIcon />
        <span className="channel__name">{channel.name}</span>
      </button>
      {people.length > 0 ? <VoiceMembers people={people} context={context} /> : null}
    </li>
  );
}

/** Joining the channel, and showing its voice view, on click; its menu on a right click. */
function useChannelActions(channel: Channel, context: ItemContext) {
  const { voice, navigation } = useServices();
  const join = () => {
    navigation.showVoice(context.server.connection.server.origin, true);
    voice.join(context.server.connection, channel.id).catch((error: unknown) => {
      console.error('Could not join voice', error);
    });
  };
  const openMenu = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    context.menu(channel, { x: event.clientX, y: event.clientY }, event.currentTarget);
  };
  return { join, openMenu };
}

/** "Join Lounge, 2 people", or "Lounge, you are here, 2 people". */
function channelLabel(t: Translate, name: string, here: boolean, count: number): string {
  return [
    here ? t('voice.channel.here', { name }) : t('voice.channel.join', { name }),
    ...(count > 0 ? [t('voice.channel.people', { count })] : []),
  ].join(', ');
}

function VoiceMembers({ people, context }: { people: VoiceState[]; context: ItemContext }) {
  return (
    <ul className="voice-members">
      {people.map((person) => (
        <VoiceMember key={person.memberId} person={person} context={context} />
      ))}
    </ul>
  );
}

function VoiceMember({ person, context }: { person: VoiceState; context: ItemContext }) {
  const { t } = useI18n();
  const { voice } = useServices();
  const { connection, state } = context.server;
  const name = state.members.get(person.memberId)?.nickname ?? t('admin.someone');
  const here = voice.isIn(connection.server.origin, person.channelId);
  const speaking = here && context.view.speaking.has(person.memberId);
  const classes = `voice-member${speaking ? ' voice-member--speaking' : ''}`;
  const me = person.memberId === state.me?.id;
  const volume = me ? undefined : () => context.volume(person.memberId);
  const watchable = me || !here ? [] : videosOf(context.view, person.memberId);
  return (
    <li className={classes} data-voice-member={person.memberId}>
      <MemberRow title={t('voice.member.volume', { name })} volume={volume}>
        <Avatar name={name} picture={state.members.get(person.memberId)?.avatar} size="small" />
        {/*
          The name stays as it is while they speak, so it never moves or truncates then;
          the ring shows it, and a screen reader finds it in the row's text. Nothing
          announces it: that would chatter on every syllable.
        */}
        <span className="voice-member__name">
          {name}
          {speaking ? <span className="visually-hidden">, {t('voice.view.speaking')}</span> : null}
        </span>
        <Switches person={person} />
      </MemberRow>
      <LiveMarks person={person} member={{ name, watchable }} origin={connection.server.origin} />
      {person.webGuests === undefined ? null : (
        <div className="voice-member__web">
          <WebGuestsMark count={person.webGuests} className="" />
        </div>
      )}
    </li>
  );
}

/** A person's row: a button that sets their volume, or plain for the member themselves. */
function MemberRow({
  title,
  volume,
  children,
}: {
  title: string;
  volume: (() => void) | undefined;
  children: ReactNode;
}) {
  if (!volume) {
    return <span className="voice-member__row">{children}</span>;
  }
  return (
    <Tooltip content={title}>
      <button type="button" className="voice-member__row" onClick={volume}>
        {children}
      </button>
    </Tooltip>
  );
}

/** The kinds of video `memberId` publishes now, as LiveKit reports them. */
function videosOf(view: VoiceView, memberId: number): VideoKind[] {
  return VIDEO_KINDS.filter((kind) => view.watch.available.has(videoKey(kind, memberId)));
}

/**
 * LIVE while the person shares a screen, and a camera while theirs is on; in the member's
 * own channel, where the video is published, each is the button that watches it.
 */
function LiveMarks(props: {
  person: VoiceState;
  member: { name: string; watchable: readonly VideoKind[] };
  origin: string;
}) {
  const { t } = useI18n();
  const { person, member } = props;
  const marks = VIDEO_KINDS.filter((kind) => (kind === 'screen' ? person.screen : person.video));
  return (
    <>
      {marks.map((kind) =>
        member.watchable.includes(kind) ? (
          <WatchVideoButton
            key={kind}
            origin={props.origin}
            video={{
              key: videoKey(kind, person.memberId),
              label: videoLabel(t, kind, member.name),
            }}
          />
        ) : (
          <LiveMark key={kind} kind={kind} />
        ),
      )}
    </>
  );
}

/** LIVE or a camera that cannot be watched from here: in another channel, or the member's own. */
function LiveMark({ kind }: { kind: VideoKind }) {
  const { t } = useI18n();
  const text = t(kind === 'screen' ? 'voice.member.sharing' : 'voice.member.camera');
  return (
    <span className={`watch-video watch-video--${kind} watch-video--mark`} title={text}>
      {kind === 'screen' ? <span aria-hidden="true">{t('voice.view.live')}</span> : <CameraIcon />}
      <span className="visually-hidden">{text}</span>
    </span>
  );
}

/** The person's microphone and speakers switches, as icons with text for screen readers. */
function Switches({ person }: { person: VoiceState }) {
  const { t } = useI18n();
  const marks = [
    {
      on: person.selfMute && !person.selfDeaf,
      text: t('voice.member.muted'),
      icon: <MicrophoneOffIcon />,
    },
    { on: person.selfDeaf, text: t('voice.member.deafened'), icon: <HeadphonesOffIcon /> },
  ];
  return (
    <>
      {marks
        .filter((mark) => mark.on)
        .map(({ text, icon }) => (
          <span key={text} className="voice-member__switch" title={text}>
            {icon}
            <span className="visually-hidden">{text}</span>
          </span>
        ))}
    </>
  );
}

/** Rename and delete, for those who may; voice channels are not moved among text ones. */
function useVoiceChannelMenu(admin: Administration) {
  const { t } = useI18n();
  const [open, setOpen] = useState<{ channel: Channel; at: MenuPlacement; opener: HTMLElement }>();
  const entries = open
    ? channelAdminEntries(t, admin, open.channel).filter((entry) => entry.kind !== 'separator')
    : [];
  const close = (restore: boolean) => {
    setOpen(undefined);
    if (restore) {
      open?.opener.focus();
    }
  };
  const element =
    open && entries.length > 0 ? (
      <Menu options={{ label: open.channel.name, entries, at: open.at, close }} />
    ) : null;
  return {
    open: (channel: Channel, at: MenuPlacement, opener: HTMLElement) =>
      setOpen({ channel, at, opener }),
    element,
  };
}
