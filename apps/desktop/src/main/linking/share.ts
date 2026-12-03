// What linking copies of the person's profile and settings (ADR 0011, 0016, 0032): the
// host exports them for the bundle; the guest applies them through the settings store's
// and the profile's own validation, part by part, so one part it cannot accept leaves the
// rest standing. What belongs to the computer stays: audio and video devices, the window,
// imported fonts.

import type { FontChoice, ProfileField, Settings, SettingsUpdate } from '../../shared/settings';
import type { ProfileHandlers } from '../profile/handlers';
import type { ServerEntry } from '../servers/registry';
import { changeSchema } from '../settings/schema';
import type { SettingsStore } from '../settings/store';
import { type Bundle, type BundleProfile, MAX_LINKED_PICTURE } from './bundle';
import { type Fields, isRecord } from './channel';

/** The settings linking copies; the others are about this computer. */
const SHARED_SETTINGS = ['locale', 'appearance', 'voice', 'layout', 'notices', 'updates'] as const;

/** The host's profile and settings for the bundle, and its default picture's bytes. */
export interface SharedProfile {
  readonly profile: Omit<BundleProfile, 'picture'>;
  readonly settings: Fields;
  readonly picture?: Uint8Array;
}

/** An imported font is a file on this computer: elsewhere, the theme's font stands in. */
const portable = (font: unknown): unknown =>
  typeof font === 'string' && font.startsWith('custom:') ? ('theme' satisfies FontChoice) : font;

function withoutLocalFonts(appearance: unknown): unknown {
  return isRecord(appearance)
    ? {
        ...appearance,
        uiFont: portable(appearance.uiFont),
        codeFont: portable(appearance.codeFont),
      }
    : appearance;
}

/** The settings the bundle carries. */
export function exportSettings(settings: Settings): Fields {
  const shared: Record<string, unknown> = {};
  for (const key of SHARED_SETTINGS) {
    shared[key] = key === 'appearance' ? withoutLocalFonts(settings[key]) : settings[key];
  }
  return shared;
}

/** The parts of `shared` that are valid settings changes; the others are left out. */
export function importSettings(shared: Fields): SettingsUpdate {
  const update: Record<string, unknown> = {};
  for (const key of SHARED_SETTINGS) {
    if (!Object.hasOwn(shared, key)) {
      continue;
    }
    const value = key === 'appearance' ? withoutLocalFonts(shared[key]) : shared[key];
    const parsed = changeSchema.safeParse({ [key]: value });
    if (parsed.success) {
      Object.assign(update, parsed.data);
    }
  }
  return update as SettingsUpdate;
}

/** The host's profile, settings and picture, with custom fields by server fingerprint. */
export async function shareProfile(ports: {
  readonly settings: Pick<SettingsStore, 'get'>;
  readonly servers: readonly ServerEntry[];
  readonly picture: (digest: string) => Promise<Uint8Array | undefined>;
}): Promise<SharedProfile> {
  const settings = ports.settings.get();
  const { nickname, picture, servers } = settings.profile;
  const fingerprints = new Map(ports.servers.map((entry) => [entry.origin, entry.fingerprint]));
  const custom: Record<string, readonly ProfileField[]> = {};
  for (const [origin, server] of Object.entries(servers)) {
    const fingerprint = fingerprints.get(origin);
    if (fingerprint && server.custom.length > 0) {
      custom[fingerprint] = server.custom;
    }
  }
  const bytes = picture === null ? undefined : await ports.picture(picture);
  const fits = bytes !== undefined && bytes.length > 0 && bytes.length <= MAX_LINKED_PICTURE;
  return {
    profile: { nickname: nickname === '' ? null : nickname, custom },
    settings: exportSettings(settings),
    ...(fits ? { picture: bytes } : {}),
  };
}

export interface ApplyPorts {
  readonly settings: Pick<SettingsStore, 'changeWith'>;
  readonly profile: Pick<ProfileHandlers, 'setNickname' | 'setPicture'>;
}

/** Applies the bundle's profile and settings, each part checked as untrusted input. */
export async function applyShared(ports: ApplyPorts, bundle: Bundle, picture?: Uint8Array) {
  const { nickname, custom } = bundle.profile;
  const steps: [string, () => Promise<unknown>][] = [
    ['settings', () => ports.settings.changeWith(() => importSettings(bundle.settings))],
    ['nickname', () => (nickname ? ports.profile.setNickname(nickname) : Promise.resolve())],
    ['picture', () => (picture ? ports.profile.setPicture(picture) : Promise.resolve())],
    ['server profiles', () => ports.settings.changeWith((s) => customFields(s, bundle, custom))],
  ];
  for (const [what, step] of steps) {
    await Promise.resolve()
      .then(step)
      .catch((error: unknown) => {
        const name = error instanceof Error ? error.name : 'Error';
        console.warn(`Could not apply the linked ${what} (${name})`);
      });
  }
}

/** The servers' own fields, by origin, as the bundle's servers name them. */
function customFields(
  settings: Settings,
  bundle: Bundle,
  custom: BundleProfile['custom'],
): SettingsUpdate {
  const servers = { ...settings.profile.servers };
  for (const server of bundle.servers) {
    const fields = Object.hasOwn(custom, server.fingerprint) ? custom[server.fingerprint] : [];
    if (fields && fields.length > 0) {
      servers[server.origin] = { custom: [...fields], sent: {} };
    }
  }
  return { profile: { ...settings.profile, servers } };
}
