// A real LiveKit room for the watch page's real-LiveKit test: tokens signed here, a
// publisher in a browser of its own that shares a generated screen with sound, and the
// room's metadata set and the room deleted through LiveKit's API, as the server does. scripts/watch-livekit-e2e.sh starts LiveKit and
// names it in WATCH_E2E_LIVEKIT_*.

import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { type Browser, chromium, type Page } from '@playwright/test';

const env = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set; run this test with mise run test:watch-livekit`);
  }
  return value;
};

export const livekit = () => ({
  url: env('WATCH_E2E_LIVEKIT_URL'),
  key: env('WATCH_E2E_LIVEKIT_KEY'),
  secret: env('WATCH_E2E_LIVEKIT_SECRET'),
});

/** A fresh room's name: no PartyCast server's, so the test's server leaves it alone. */
export const roomName = () => `watch-e2e-${randomUUID()}`;

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A LiveKit access token (HS256) for `identity`, named `name` if any, with `video` grants. */
export function sign(identity: string, name: string, video: Record<string, unknown>): string {
  const { key, secret } = livekit();
  const now = Math.floor(Date.now() / 1000);
  const header = base64url({ alg: 'HS256', typ: 'JWT' });
  const named = name === '' ? {} : { name };
  const claims = base64url({
    iss: key,
    sub: identity,
    ...named,
    nbf: now - 10,
    exp: now + 600,
    video,
  });
  const signature = createHmac('sha256', secret).update(`${header}.${claims}`).digest('base64url');
  return `${header}.${claims}.${signature}`;
}

/** What the server gives a guest: subscribe only, no name, hidden (voice.md §8). */
export const guestToken = (room: string) =>
  sign(`guest-${randomUUID()}`, '', {
    room,
    roomJoin: true,
    canSubscribe: true,
    canPublish: false,
    canPublishData: false,
    canUpdateOwnMetadata: false,
    hidden: true,
  });

/** What the sharing member gets in the watch room: publish its share, its sound and microphone. */
const memberToken = (room: string) =>
  sign('1', 'Bia', {
    room,
    roomJoin: true,
    canSubscribe: false,
    canPublish: true,
    canPublishSources: ['screen_share', 'screen_share_audio', 'microphone'],
    canPublishData: false,
  });

// livekit-client's ES module build, beside the entry point Node.js resolves.
const require = createRequire(import.meta.url);
const CLIENT = readFileSync(
  join(dirname(require.resolve('livekit-client')), 'livekit-client.esm.mjs'),
);

/** The publisher's page: a moving picture as a screen share and a tone as its sound. */
const PUBLISHER = `<!doctype html><meta charset="utf-8"><canvas width="640" height="360"></canvas>
<script type="module">
import { Room, Track } from './livekit-client.mjs';
const canvas = document.querySelector('canvas');
const context = canvas.getContext('2d');
let frame = 0;
setInterval(() => {
  frame += 1;
  context.fillStyle = 'hsl(' + ((frame * 9) % 360) + ' 70% 45%)';
  context.fillRect(0, 0, 640, 360);
  context.fillStyle = '#fff';
  context.fillRect((frame * 12) % 600, 160, 40, 40);
}, 33);
const audio = new AudioContext();
const oscillator = audio.createOscillator();
const sound = audio.createMediaStreamDestination();
oscillator.connect(sound);
oscillator.start();
const pcs = [];
const Native = window.RTCPeerConnection;
window.RTCPeerConnection = function (...args) {
  const pc = new Native(...args);
  pcs.push(pc);
  pc.addEventListener('icecandidate', (event) => {
    if (event.candidate) window.diag.push('local ' + event.candidate.candidate);
  });
  pc.addEventListener('icecandidateerror', (event) => {
    window.diag.push('candidate error ' + event.errorCode + ' ' + event.errorText + ' ' + event.url);
  });
  const add = pc.addIceCandidate.bind(pc);
  pc.addIceCandidate = (candidate) => {
    window.diag.push('remote ' + (candidate && candidate.candidate));
    return add(candidate).catch((error) => {
      window.diag.push('remote refused ' + error);
      throw error;
    });
  };
  return pc;
};
window.RTCPeerConnection.prototype = Native.prototype;
window.RTCPeerConnection.generateCertificate = Native.generateCertificate;
window.diag = [];
window.pairs = async () => {
  const found = [];
  for (const pc of pcs) {
    found.push('pc ' + pc.connectionState + ' ice ' + pc.iceConnectionState + ' gather ' + pc.iceGatheringState);
    try {
      const stats = await pc.getStats();
      stats.forEach((report) => {
        if (report.type === 'candidate-pair') {
          found.push('pair ' + report.state + ' sent ' + report.requestsSent + ' got ' + report.responsesReceived + ' local ' + report.localCandidateId + ' remote ' + report.remoteCandidateId);
        }
        if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
          found.push(report.type + ' ' + report.id + ' ' + report.candidateType + ' ' + report.address + ':' + report.port + ' ' + report.protocol);
        }
      });
    } catch (error) {
      found.push('stats failed ' + error);
    }
  }
  return found;
};
setInterval(async () => { window.lastPairs = await window.pairs(); }, 500);
window.publish = async (url, token, microphone) => {
  if (microphone) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    window.diag.push('microphone granted ' + stream.getAudioTracks().length);
  }
  const room = new Room();
  try {
    await room.connect(url, token);
  } catch (error) {
    throw new Error(String(error) + ' DIAG ' + JSON.stringify({ diag: window.diag, pairs: window.lastPairs }));
  }
  const [video] = canvas.captureStream(30).getVideoTracks();
  await room.localParticipant.publishTrack(video, { source: Track.Source.ScreenShare });
  const [tone] = sound.stream.getAudioTracks();
  await room.localParticipant.publishTrack(tone, { source: Track.Source.ScreenShareAudio });
};
</script>`;

/** Where the publisher's page is, answered by the test: nothing listens there. */
const PUBLISHER_ORIGIN = 'http://127.0.0.1:9';

/** Shares a generated screen with sound into `room`, from a browser of its own. */
export async function publish(room: string): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({
    args: [
      '--autoplay-policy=no-user-gesture-required',
      // A page the test answers has no address, so Chromium counts it as public and would
      // keep it from the loopback LiveKit. The guest's page comes from the real server.
      '--disable-features=LocalNetworkAccessChecks',
      ...(process.env.WATCH_E2E_PUBLISHER_MIC
        ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
        : []),
    ],
  });
  const page = await browser.newPage();
  await page.route(`${PUBLISHER_ORIGIN}/**`, (route) => {
    const script = route.request().url().endsWith('.mjs');
    return route.fulfill(
      script
        ? { body: CLIENT, contentType: 'text/javascript' }
        : { body: PUBLISHER, contentType: 'text/html' },
    );
  });
  await page.goto(`${PUBLISHER_ORIGIN}/`);
  await page.waitForFunction(() => 'publish' in window);
  await page.evaluate(
    ([url, token, microphone]) => Reflect.get(window, 'publish')(url, token, microphone),
    [livekit().url, memberToken(room), Boolean(process.env.WATCH_E2E_PUBLISHER_MIC)] as const,
  );
  return { browser, page };
}

/** Calls LiveKit's RoomService `method` about `room`, signed as the server signs. */
async function roomService(method: string, room: string, body: Record<string, unknown>) {
  const token = sign('watch-e2e-admin', 'admin', { room, roomCreate: true, roomAdmin: true });
  const url = livekit().url.replace(/^ws/, 'http');
  const response = await fetch(`${url}/twirp/livekit.RoomService/${method}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ room, ...body }),
  });
  if (!response.ok) {
    throw new Error(`${method} answered ${response.status}: ${await response.text()}`);
  }
}

/** Deletes `room`, as the server does when a link ends. */
export const deleteRoom = (room: string) => roomService('DeleteRoom', room, {});

/** Sets `room`'s metadata to `metadata`, as the server writes how many watch. */
export const setMetadata = (room: string, metadata: string) =>
  roomService('UpdateRoomMetadata', room, { metadata });

/** A signature of the video's current frame, drawn small. */
export function frame(page: Page): Promise<string> {
  return page.evaluate(() => {
    const video = document.querySelector('video');
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 18;
    const context = canvas.getContext('2d');
    if (!video || !context || video.videoWidth === 0) {
      return '';
    }
    context.drawImage(video, 0, 0, 32, 18);
    return Array.from(context.getImageData(0, 0, 32, 18).data).join(',');
  });
}
