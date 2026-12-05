// The catalog cannot drift from the settings: every section is rendered in the states
// that between them show every setting, and
// - every `data-setting` on the page names a catalog entry of that section;
// - every form control, label and field label sits in an element with `data-setting`;
// - every group of fields (a fieldset, a settings group) holds a setting;
// - every catalog entry of the section is on the page in one of the states.
// What it cannot see: that an entry's words fit the control, a setting shown only in a
// state not rendered here, and a new setting made of buttons alone outside any group.

import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { MUTE_FOREVER } from '../../../shared/notifications';
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/settings';
import { App } from '../../App';
import { SETTINGS_SECTIONS, type SettingsSection } from '../../app/overlays';
import { settle } from '../../test-support/chat';
import { ORIGIN, testServices } from '../../test-support/render';
import { CATALOG_ENTRIES, type SettingId } from './catalog';

type Change = Partial<Pick<Settings, 'voice' | 'appearance'>>;

/** The states that, between them, show every setting. */
const STATES: readonly (readonly [string, Change])[] = [
  ['as they start', {}],
  [
    'in push to talk, following the system',
    {
      voice: { ...DEFAULT_SETTINGS.voice, inputMode: 'pushToTalk' },
      appearance: { ...DEFAULT_SETTINGS.appearance, followSystem: true },
    },
  ],
];

/** The app with one server joined, so its notifications show, in `change`'s state. */
async function openApp(change: Change) {
  const services = testServices();
  services.bridge.settings.change(change);
  await services.settings.load();
  services.bridge.servers.list.mockResolvedValue([
    { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 },
  ]);
  // Muted, so the notifications show their Unmute too.
  services.bridge.notifications.settings.mockResolvedValue({
    servers: { [ORIGIN]: { muteUntil: MUTE_FOREVER, channels: {} } },
  });
  const view = render(<App services={services} />);
  await screen.findByRole('heading', { name: 'Os Amigos', level: 1 });
  await act(() => services.notificationSettings.load());
  return { services, view };
}

const LABELLING = 'input, select, textarea, label, .field-label:not(legend)';
const GROUPS = 'fieldset, section.user-settings__group';

/** What breaks the rules in the panel shown, and the settings it shows. */
function inspect(panel: HTMLElement, section: SettingsSection) {
  const ours = new Set(CATALOG_ENTRIES.filter((e) => e.section === section).map((e) => e.id));
  const marked = [...panel.querySelectorAll<HTMLElement>('[data-setting]')];
  const found = marked.map((element) => element.dataset.setting ?? '');
  const describe = (element: Element) => element.outerHTML.slice(0, 120);
  const unlisted = found.filter((id) => !ours.has(id as SettingId));
  const unmarked = [...panel.querySelectorAll(LABELLING)]
    .filter((element) => !element.closest('[data-setting]'))
    .map(describe);
  const empty = [...panel.querySelectorAll(GROUPS)]
    .filter((group) => !(group.closest('[data-setting]') || group.querySelector('[data-setting]')))
    .map(describe);
  return { found, problems: { unlisted, unmarked, empty } };
}

describe('the settings catalog', () => {
  it.each(SETTINGS_SECTIONS)('matches every setting in %s, and only those', async (section) => {
    const seen = new Set<string>();
    for (const [, change] of STATES) {
      const { services, view } = await openApp(change);
      act(() => services.overlays.open({ kind: 'settings', section }));
      await settle();
      const { found, problems } = inspect(screen.getByRole('tabpanel'), section);
      expect(problems).toEqual({ unlisted: [], unmarked: [], empty: [] });
      for (const id of found) {
        seen.add(id);
      }
      view.unmount();
    }
    const listed = CATALOG_ENTRIES.filter((entry) => entry.section === section);
    expect([...seen].sort()).toEqual(listed.map((entry) => entry.id).sort());
  });
});
