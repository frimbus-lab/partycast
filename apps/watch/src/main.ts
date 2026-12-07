// The watch page: `<origin>/watch#<code>`. It reads the code from the fragment, asks for a
// name, and plays the member's screen share with its sound. It stores nothing (no cookies,
// no storage), loads nothing from elsewhere, and asks for no camera, microphone or screen.

import '@fontsource-variable/figtree/wght.css';
import './styles.css';

import { codeFromFragment } from './code';
import { chooseLanguage, STRINGS } from './i18n';
import type { ConnectStream } from './stream';
import { httpTokenApi } from './token-api';
import { findElements } from './view/elements';
import { bindPlayer } from './view/player';
import { Renderer, renderStatic } from './view/render';
import { Watch } from './watch';

/** livekit-client, the bulk of the page, loads as its own chunk while the guest types. */
function liveKitLoader(): () => Promise<ConnectStream> {
  let loading: Promise<ConnectStream> | undefined;
  const load = () => {
    loading ??= import('./livekit-stream').then((module) => module.connectLiveKit);
    // A failed load is tried again on the next attempt to watch.
    void loading.catch(() => {
      loading = undefined;
    });
    return loading;
  };
  void load().catch(() => undefined);
  return load;
}

function start(): void {
  const language = chooseLanguage(navigator.languages);
  const strings = STRINGS[language];
  const elements = findElements(document);
  renderStatic(elements, strings, language);
  const renderer = new Renderer(elements, strings);
  let audio: AudioContext | undefined;
  const watch = new Watch({
    code: codeFromFragment(location.hash),
    api: httpTokenApi(window.fetch.bind(window), location.origin),
    stream: liveKitLoader(),
    target: () => {
      // Created and resumed in the guest's gesture, so the browser lets it play sound.
      audio ??= new AudioContext();
      audio.resume().catch(() => undefined);
      return { video: elements.video, audio };
    },
    render: (state) => renderer.render(state),
  });
  elements.form.addEventListener('submit', (event) => {
    event.preventDefault();
    watch.submit(elements.name.value);
  });
  elements.retry.addEventListener('click', () => watch.retry());
  bindPlayer(elements, strings, watch);
  addEventListener('pagehide', () => watch.leave());
  // Another link pasted into this tab changes only the fragment: start over with its code.
  addEventListener('hashchange', () => location.reload());
}

start();
