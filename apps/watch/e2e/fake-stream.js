// @ts-check
// A test double of the page's LiveKit chunk (src/livekit-stream.ts): the browser tests serve
// it in place of the real chunk. It plays a generated picture, a moving bar on a coloured
// field, or a still one for screenshots, and a generated tone through the audio context the
// page made in the guest's gesture. `window.watchFake` lets a test send the room's events
// and read what the page asked of it; `window.watchFakeSetup`, set before the page loads,
// changes how it behaves.

/**
 * @typedef {import('../src/stream').ConnectOptions} ConnectOptions
 * @typedef {import('../src/stream').StreamEvent} StreamEvent
 * @typedef {{ fail?: boolean, still?: boolean, picture?: boolean, soundBlocked?: boolean, watching?: number }} Setup
 */

const control = {
  /** @type {ConnectOptions | undefined} */
  options: undefined,
  connections: 0,
  /** @type {number | undefined} */
  volume: undefined,
  disconnected: 0,
  soundStarted: false,
  /** @param {StreamEvent} _event */
  emit: (_event) => {},
};
Object.assign(window, { watchFake: control });

/**
 * A canvas that draws a picture, moving unless `still`.
 * @param {boolean} still
 */
function picture(still) {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext('2d');
  let frame = 0;
  const draw = () => {
    if (!context) {
      return;
    }
    frame += still ? 0 : 1;
    context.fillStyle = '#2b6cb0';
    context.fillRect(0, 0, 1280, 720);
    context.fillStyle = '#f5b841';
    context.fillRect((frame * 16) % 1180, 300, 100, 120);
  };
  draw();
  return { canvas, timer: setInterval(draw, 40) };
}

/**
 * A tone at `volume`, through `audio`.
 * @param {AudioContext} audio
 * @param {number} volume
 */
function tone(audio, volume) {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  gain.gain.value = volume;
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start();
  return { oscillator, gain };
}

/** @param {ConnectOptions} options */
export async function connectLiveKit(options) {
  /** @type {Setup} */
  const setup = Reflect.get(window, 'watchFakeSetup') ?? {};
  control.connections += 1;
  if (setup.fail) {
    throw new Error('LiveKit cannot be reached');
  }
  control.options = options;
  control.volume = options.volume;
  const { canvas, timer } = picture(setup.still ?? false);
  const stream = canvas.captureStream?.(25);
  const sound = tone(options.target.audio, options.volume);
  control.emit = (event) => {
    if (event.type === 'picture') {
      options.target.video.srcObject = event.present && stream ? stream : null;
    }
    options.onEvent(event);
  };
  setTimeout(() => {
    control.emit({ type: 'sound', blocked: setup.soundBlocked ?? false });
    control.emit({ type: 'watching', count: setup.watching ?? 2 });
    if (setup.picture ?? true) {
      control.emit({ type: 'picture', present: true });
    }
  });
  return {
    /** @param {number} volume */
    setVolume: (volume) => {
      control.volume = volume;
      sound.gain.gain.value = volume;
    },
    startSound: async () => {
      control.soundStarted = true;
      options.onEvent({ type: 'sound', blocked: false });
    },
    disconnect: async () => {
      clearInterval(timer);
      sound.oscillator.stop();
      control.disconnected += 1;
    },
  };
}
