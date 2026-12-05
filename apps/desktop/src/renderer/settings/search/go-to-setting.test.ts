import { describe, expect, it } from 'vitest';

import { settingEntry } from './catalog';
import { controlOf, landing } from './go-to-setting';

/** A page made of `html`, as the settings panel would hold it. */
function page(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe('going to a setting', () => {
  it('focuses the control itself, its chosen option, or its first enabled control', () => {
    const root = page(`
      <select data-setting="language"></select>
      <fieldset data-setting="inputMode"><input type="radio"><input type="radio" checked></fieldset>
      <div data-setting="soundVolume"><input type="range" disabled></div>
      <section data-setting="version" tabindex="-1"></section>`);
    const at = (id: string) =>
      root.querySelector<HTMLElement>(`[data-setting="${id}"]`) as HTMLElement;
    expect(controlOf(at('language'))).toBe(at('language'));
    expect(controlOf(at('inputMode'))).toBe(root.querySelector('input:checked'));
    expect(controlOf(at('soundVolume'))).toBeUndefined();
    expect(controlOf(at('version'))).toBe(at('version'));
  });

  it('waits for a setting that is not there yet, unless the state hides it', () => {
    const tab = document.createElement('button');
    const empty = page('');
    expect(landing(empty, settingEntry('microphone'), tab)).toBeUndefined();
    expect(landing(empty, settingEntry('serverNotifications'), tab)).toEqual({
      focus: tab,
      note: 'settings.notifications.none',
    });
    expect(landing(empty, settingEntry('releaseDelay'), tab)).toEqual({
      focus: tab,
      note: 'settingsSearch.hidden.releaseDelay',
    });
  });
});
