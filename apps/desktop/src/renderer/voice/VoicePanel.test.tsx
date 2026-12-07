import type { VoiceToken } from '@partycast/protocol';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type InputMode } from '../../shared/settings';
import { ServicesContext } from '../app/services';
import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { renderWith, type TestServices, testServices } from '../test-support/render';
import { NO_WATCH_LINKS } from '../test-support/watch-room';
import { usePushToTalk, useVoiceFollowsServers } from './hooks';
import { InputSettings } from './InputSettings';
import { problemText, VoicePanel } from './VoicePanel';
import { STATS_INTERVAL_MS, VoiceStatsSection } from './VoiceStats';
import type { VoiceServer } from './voice-session';

const ORIGIN = 'https://amigos.example.com';

function server(sources: VoiceToken['sources'] = ['microphone']): VoiceServer {
  return {
    server: { origin: ORIGIN, fingerprint: 'pc1-x' },
    mediaUrl: ORIGIN,
    voiceToken: () => Promise.resolve({ ok: true, value: { token: 'lk', sources } }),
    setVoice: vi.fn(),
    voiceWithdrawn: vi.fn(),
    ...NO_WATCH_LINKS,
  };
}

async function inVoice(services: TestServices, sources?: VoiceToken['sources']) {
  await act(async () => {
    await services.voice.join(server(sources), 5);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function pushToTalkServices(inputMode: InputMode = 'pushToTalk') {
  const services = testServices();
  services.bridge.settings.change({ voice: { ...DEFAULT_SETTINGS.voice, inputMode } });
  await services.settings.load();
  return services;
}

describe('VoicePanel', () => {
  it('shows nothing outside voice, and a problem until dismissed', async () => {
    const { container, services } = renderWith(<VoicePanel here={ORIGIN} />);
    expect(container.textContent).toBe('');
    services.rooms.prepare = (room) => {
      room.connectResult = Promise.reject(new Error('down'));
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await inVoice(services);
    expect(screen.getByRole('alert').textContent).toContain('Can’t reach the voice server.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('says when the member can only listen, with the microphone off', async () => {
    const { services } = renderWith(<VoicePanel here={ORIGIN} />);
    await inVoice(services, []);
    expect(screen.getByText('You can only listen in this channel', { selector: 'p' })).toBeTruthy();
    const mute = screen.getByRole('button', { name: 'Mute' });
    expect(mute.hasAttribute('disabled')).toBe(true);
    expect(mute.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says to hold the key in push-to-talk mode, and when talking', async () => {
    const services = await pushToTalkServices();
    renderWith(<VoicePanel here={ORIGIN} />, 'en', services);
    await inVoice(services);
    expect(screen.getByText('Hold ` to talk')).toBeTruthy();
    act(() => services.voice.talk(true));
    expect(screen.getByText('Talking')).toBeTruthy();
    act(() => services.rooms.last.events.state('reconnecting'));
    expect(screen.getByRole('status').textContent).toBe('Reconnecting voice…');
  });

  it('says to hold the key to mute in push-to-mute, and when it mutes, as muted', async () => {
    const services = await pushToTalkServices('pushToMute');
    renderWith(<VoicePanel here={ORIGIN} />, 'en', services);
    await inVoice(services);
    expect(screen.getByText('Hold ` to mute')).toBeTruthy();
    act(() => services.voice.talk(true));
    const muting = screen.getByText('Muted while ` is held');
    expect(muting.className).toContain('voice-panel__ptt--muting');
    // As in push-to-talk, the key is not the mute switch: the switch stays as it is.
    const mute = screen.getByRole('button', { name: 'Mute' });
    expect(mute.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(mute);
    expect(screen.queryByText('Muted while ` is held')).toBeNull();
  });

  it('goes to the voice view from another server, never pressed there', async () => {
    const services = testServices();
    renderWith(<VoicePanel here="https://other.example.com" />, 'en', services);
    await inVoice(services);
    const opened: string[] = [];
    services.navigation.onOpen((origin) => opened.push(origin));
    act(() => services.navigation.showVoice(ORIGIN, true));
    const button = screen.getByRole('button', { name: 'Voice view' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(opened).toEqual([ORIGIN]);
    expect(services.navigation.voiceView(ORIGIN)).toBe(true);
  });

  it('words every problem', () => {
    const { t } = createTranslator('en');
    expect(problemText(t, 'replaced')).toBe('You joined this voice channel on another device.');
    expect(problemText(t, { refused: { reason: 'rate_limited' } })).toMatch(
      /^Couldn’t join voice\. /,
    );
  });
});

describe('VoiceStatsSection', () => {
  it('measures every two seconds while in voice on the server', async () => {
    const services = testServices();
    renderWith(<VoiceStatsSection origin={ORIGIN} />, 'en', services);
    expect(screen.queryByText('Voice')).toBeNull();
    await inVoice(services);
    services.rooms.last.statsResult = { roundTrip: 41.6, sentLoss: 0.0123 };
    await act(async () => {
      services.clock.advance(STATS_INTERVAL_MS);
      await Promise.resolve();
    });
    expect(screen.getByText('Voice')).toBeTruthy();
    expect(screen.getByText('42 ms')).toBeTruthy();
    expect(screen.getByText('1.2%')).toBeTruthy();
    expect(screen.getByText('Measuring…')).toBeTruthy();
  });
});

describe('InputSettings', () => {
  it('switches to push-to-talk and captures a new key, Escape cancelling', async () => {
    const { services } = renderWith(<InputSettings />);
    fireEvent.click(screen.getByRole('radio', { name: /Push to talk/ }));
    await act(async () => undefined);
    expect(services.settings.get().voice.inputMode).toBe('pushToTalk');
    const change = screen.getByRole('button', { name: 'Change key' });
    fireEvent.click(change);
    fireEvent.keyDown(change, { key: 'Escape', code: 'Escape' });
    await act(async () => undefined);
    expect(services.settings.get().voice.pushToTalkKey).toBe('Backquote');
    fireEvent.click(change);
    expect(change.textContent).toBe('Press a key… (Escape cancels)');
    fireEvent.keyDown(change, { key: 'v', code: 'KeyV' });
    await act(async () => undefined);
    expect(services.settings.get().voice.pushToTalkKey).toBe('KeyV');
    expect(screen.getByText('V')).toBeTruthy();
    fireEvent.keyDown(change, { key: 'b', code: 'KeyB' });
    expect(services.settings.get().voice.pushToTalkKey).toBe('KeyV');
  });

  it('refuses Enter and Tab as the key, and says when a change was not saved', async () => {
    const services = await pushToTalkServices();
    renderWith(<InputSettings />, 'en', services);
    const change = screen.getByRole('button', { name: 'Change key' });
    fireEvent.click(change);
    fireEvent.keyDown(change, { key: 'Enter', code: 'Enter' });
    fireEvent.keyDown(change, { key: 'Tab', code: 'Tab' });
    expect(change.hasAttribute('data-key-capture')).toBe(true);
    vi.spyOn(services.settings, 'changeFrom').mockRejectedValue(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fireEvent.keyDown(change, { key: 'v', code: 'KeyV' });
    await act(async () => undefined);
    expect(screen.getByRole('alert').textContent).toBe(
      'The input setting was not changed. Try again.',
    );
    expect(services.settings.get().voice.pushToTalkKey).toBe('Backquote');
  });
});

function Hooks({ services }: { services: TestServices }) {
  usePushToTalk(services, services.settings.get().voice);
  useVoiceFollowsServers(services);
  return null;
}

function renderHooks(services: TestServices, panel = false) {
  return render(
    <ServicesContext value={services}>
      <I18nContext value={createTranslator('en')}>
        <Hooks services={services} />
        <input aria-label="Message" />
        <InputSettings />
        {panel ? <VoicePanel here={ORIGIN} /> : null}
      </I18nContext>
    </ServicesContext>,
  );
}

describe('push-to-talk and forgotten servers', () => {
  it('opens the microphone while the key is held in voice, and closes it when let go', async () => {
    const services = await pushToTalkServices();
    renderHooks(services);
    await inVoice(services);
    const microphone = () => services.rooms.last.microphoneOpen;
    expect(microphone()).toBe(false);
    fireEvent.keyDown(window, { code: 'Backquote' });
    await act(async () => undefined);
    expect(microphone()).toBe(true);
    fireEvent.keyDown(window, { code: 'Backquote', repeat: true });
    fireEvent.keyUp(window, { code: 'KeyV' });
    expect(services.voice.getView().talking).toBe(true);
    fireEvent.keyUp(window, { code: 'Backquote' });
    await act(async () => undefined);
    expect(microphone()).toBe(true);
    await act(async () => services.clock.advance(DEFAULT_SETTINGS.voice.releaseDelay));
    expect(microphone()).toBe(false);
    fireEvent.keyDown(window, { code: 'Backquote' });
    fireEvent.blur(window);
    await act(async () => services.clock.advance(DEFAULT_SETTINGS.voice.releaseDelay));
    expect(microphone()).toBe(false);
  });

  it('closes the microphone while the key is held in push-to-mute', async () => {
    const services = await pushToTalkServices('pushToMute');
    renderHooks(services);
    await inVoice(services);
    const microphone = () => services.rooms.last.microphoneOpen;
    expect(microphone()).toBe(true);
    fireEvent.keyDown(window, { code: 'Backquote' });
    await act(async () => undefined);
    expect(microphone()).toBe(false);
    fireEvent.keyUp(window, { code: 'Backquote' });
    await act(async () => undefined);
    expect(microphone()).toBe(true);
  });

  it('keeps push-to-mute muted when the window loses focus with the key held', async () => {
    const services = await pushToTalkServices('pushToMute');
    renderHooks(services, true);
    await inVoice(services);
    const microphone = () => services.rooms.last.microphoneOpen;
    fireEvent.keyDown(window, { code: 'Backquote' });
    fireEvent.blur(window);
    await act(async () => undefined);
    expect(microphone()).toBe(false);
    const latched = screen.getByText('Still muted: press ` once to talk again');
    expect(latched.className).toContain('voice-panel__ptt--muting');
    fireEvent.keyDown(window, { code: 'Backquote' });
    expect(screen.getByText('Muted while ` is held')).toBeTruthy();
    fireEvent.keyUp(window, { code: 'Backquote' });
    await act(async () => undefined);
    expect(microphone()).toBe(true);
    expect(screen.getByText('Hold ` to mute')).toBeTruthy();
  });

  it('types instead of talking in a text field, or while a key is being chosen', async () => {
    const services = await pushToTalkServices();
    renderHooks(services);
    await inVoice(services);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), { code: 'Backquote' });
    expect(services.voice.getView().talking).toBe(false);
    const change = screen.getByRole('button', { name: 'Change key' });
    fireEvent.click(change);
    fireEvent.keyDown(change, { code: 'Backquote', key: '`' });
    expect(services.voice.getView().talking).toBe(false);
  });

  it('leaves voice when its server is forgotten', async () => {
    const services = testServices();
    render(<Hooks services={services} />);
    await inVoice(services);
    act(() => services.connections.sync([]));
    expect(services.voice.getView().phase).toBe('idle');
  });
});
