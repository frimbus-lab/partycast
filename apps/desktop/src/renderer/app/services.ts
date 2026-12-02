// Everything the UI reaches outside React, built once by the composition root (main.tsx)
// and replaced with test doubles in component tests.

import { createContext, useContext } from 'react';

import type { DesktopApi } from '../../shared/api';
import type { AppearanceClient } from '../appearance/appearance-client';
import type { PreviewCache } from '../chat/attachments/previews';
import type { UploadRegistry } from '../chat/attachments/uploads';
import type { DeletedMessages } from '../chat/deleted';
import type { DraftStore } from '../chat/drafts';
import type { OutboxRegistry } from '../chat/outboxes';
import type { RecentReaction } from '../chat/reactions/recent';
import type { Clock } from '../connection/ports';
import type { MediaPort } from '../devices/media';
import type { Highlighting } from '../markdown/useHighlight';
import type { Navigation } from '../navigation/navigation';
import type { NotificationSettingsClient } from '../notifications/settings-client';
import type { PictureCache } from '../profile/pictures';
import type { ProfileSync } from '../profile/sync';
import type { SettingsClient } from '../settings/settings-client';
import type { ServerConnections } from '../store/server-connections';
import type { UpdatesClient } from '../updates/updates-client';
import type { CuePort } from '../voice/cues';
import type { VoiceSession } from '../voice/voice-session';
import type { Overlays } from './overlays';
import type { PendingWork } from './pending-work';

export interface Services {
  readonly bridge: DesktopApi;
  readonly connections: ServerConnections;
  /** This device's settings, stored by the main process. */
  readonly settings: SettingsClient;
  /** Members' pictures, fetched from their servers once each. */
  readonly pictures: PictureCache;
  /** Sends the default profile to the servers that follow it. */
  readonly profileSync: ProfileSync;
  /** Crops a picked picture into the 512-pixel PNG profiles keep. */
  readonly crop: (bytes: Uint8Array, type: string) => Promise<Uint8Array>;
  /** The themes and custom fonts this device has. */
  readonly appearance: AppearanceClient;
  /** The system's microphones, speakers and cameras. */
  readonly media: MediaPort;
  /** The one voice session, on whichever server it is. */
  readonly voice: VoiceSession;
  /** Plays voice's sound cues. */
  readonly cues: CuePort;
  /** The switcher, shortcut sheet or User Settings covering the app, if any. */
  readonly overlays: Overlays;
  /** Time for the views: highlights, typing expiry, throttled read marks. */
  readonly clock: Clock;
  /** Messages being sent, and failed ones, by server and channel. */
  readonly outboxes: OutboxRegistry;
  /** What the member was writing in each channel, for the session. */
  readonly drafts: DraftStore;
  /** Files being attached in each channel, for the session; never written to disk. */
  readonly uploads: UploadRegistry;
  /** Image previews of attachments, checked before they are shown. */
  readonly previews: PreviewCache;
  /** Messages deleted while shown, which leave a placeholder for the session. */
  readonly deletedMessages: DeletedMessages;
  /** The reaction the member added last, which the toolbar offers in one click. */
  readonly recentReaction: RecentReaction;
  /** The channel chosen on each server, the one on screen, and messages to open. */
  readonly navigation: Navigation;
  /** This device's notification levels and mutes, stored by the main process. */
  readonly notificationSettings: NotificationSettingsClient;
  /** Syntax colours for code blocks, worked out off the main thread. */
  readonly highlighting: Highlighting;
  /** Work in progress no other store knows of, such as a join, kept from restarts. */
  readonly pendingWork: PendingWork;
  /** This version and newer ones, from the main process's updater. */
  readonly updates: UpdatesClient;
  /** The operating system's preferred languages, e.g. `navigator.languages`. */
  readonly systemLanguages: readonly string[];
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) {
    throw new Error('useServices needs a ServicesContext provider');
  }
  return services;
}
