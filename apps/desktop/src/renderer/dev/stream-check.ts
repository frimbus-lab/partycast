/**
 * Encodes a 1080p60 screen capture exactly as a screen share would be sent (H.264,
 * one layer, motion content, frame rate preferred over resolution) over a loopback
 * connection, and reports what the encoder actually achieves. No server is involved.
 */

export interface StreamStats {
  /** For example `MediaFoundationVideoEncodeAccelerator` (hardware) or `OpenH264` (software). */
  readonly encoder: string;
  readonly hardware: boolean | undefined;
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly kbps: number;
  /** Average milliseconds spent encoding each frame. */
  readonly encodeMs: number;
  /** `none`, `cpu`, `bandwidth` or `other`. */
  readonly limitation: string;
}

export interface StreamCheck {
  stop(): void;
}

const CAPTURE: MediaStreamConstraints = {
  video: { width: 1920, height: 1080, frameRate: 60 },
  audio: false,
};

export async function startStreamCheck(
  maxBitrate: number,
  onStats: (stats: StreamStats) => void,
): Promise<StreamCheck> {
  const stream = await navigator.mediaDevices.getDisplayMedia(CAPTURE);
  const [track] = stream.getVideoTracks();
  if (!track) {
    throw new Error('The capture has no video track');
  }
  track.contentHint = 'motion';
  const sender = new RTCPeerConnection();
  const receiver = new RTCPeerConnection();
  try {
    await connectLoopback(sender, receiver, track, maxBitrate);
  } catch (error) {
    closeAll(stream, sender, receiver);
    throw error;
  }
  const poll = pollStats(sender, onStats);
  return {
    stop() {
      clearInterval(poll);
      closeAll(stream, sender, receiver);
    },
  };
}

async function connectLoopback(
  sender: RTCPeerConnection,
  receiver: RTCPeerConnection,
  track: MediaStreamTrack,
  maxBitrate: number,
): Promise<void> {
  sender.onicecandidate = ({ candidate }) => candidate && void receiver.addIceCandidate(candidate);
  receiver.onicecandidate = ({ candidate }) => candidate && void sender.addIceCandidate(candidate);
  const transceiver = sender.addTransceiver(track, {
    direction: 'sendonly',
    sendEncodings: [{ maxBitrate, maxFramerate: 60 }],
  });
  transceiver.setCodecPreferences(h264First());
  const parameters = transceiver.sender.getParameters();
  await transceiver.sender.setParameters({
    ...parameters,
    degradationPreference: 'maintain-framerate',
  });
  await sender.setLocalDescription();
  await receiver.setRemoteDescription(sender.localDescription as RTCSessionDescription);
  await receiver.setLocalDescription();
  const answer = receiver.localDescription as RTCSessionDescription;
  await sender.setRemoteDescription({ type: 'answer', sdp: pinBitrate(answer.sdp, maxBitrate) });
}

/**
 * Starts bandwidth estimation at the preset instead of ramping up from a few hundred
 * kbps, so the check measures the encoder rather than a loopback warm-up.
 */
export function pinBitrate(sdp: string, bitsPerSecond: number): string {
  const kbps = Math.round(bitsPerSecond / 1000);
  return sdp.replace(
    /^(a=fmtp:\d+ .*)$/gm,
    `$1;x-google-start-bitrate=${kbps};x-google-min-bitrate=${kbps}`,
  );
}

function h264First(): RTCRtpCodec[] {
  const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
  const isH264 = (codec: RTCRtpCodec) => codec.mimeType.toLowerCase() === 'video/h264';
  if (!codecs.some(isH264)) {
    throw new Error('This build cannot encode H.264');
  }
  return [...codecs.filter(isH264), ...codecs.filter((codec) => !isH264(codec))];
}

function pollStats(
  sender: RTCPeerConnection,
  onStats: (stats: StreamStats) => void,
): ReturnType<typeof setInterval> {
  let previous: { bytes: number; time: number } | undefined;
  return setInterval(() => {
    sender.getStats().then((report) => {
      const outbound = findOutbound(report);
      if (!outbound) {
        return;
      }
      const bytes = outbound.bytesSent ?? 0;
      const kbps = previous
        ? ((bytes - previous.bytes) * 8) / (outbound.timestamp - previous.time)
        : 0;
      previous = { bytes, time: outbound.timestamp };
      onStats(toStats(outbound, report, kbps));
    }, console.error);
  }, 1000);
}

/** Chromium fields not yet in the DOM typings. */
interface ChromiumOutbound extends RTCOutboundRtpStreamStats {
  encoderImplementation?: string;
  powerEfficientEncoder?: boolean;
}

export function findOutbound(report: RTCStatsReport): ChromiumOutbound | undefined {
  for (const stats of report.values()) {
    if (stats.type === 'outbound-rtp' && stats.kind === 'video') {
      return stats as ChromiumOutbound;
    }
  }
  return undefined;
}

export function toStats(
  outbound: ChromiumOutbound,
  report: RTCStatsReport,
  kbps: number,
): StreamStats {
  const codec = outbound.codecId ? report.get(outbound.codecId)?.mimeType : undefined;
  const frames = outbound.framesEncoded ?? 0;
  return {
    encoder: outbound.encoderImplementation ?? 'unknown',
    hardware: outbound.powerEfficientEncoder,
    codec: typeof codec === 'string' ? codec.replace('video/', '') : 'unknown',
    width: outbound.frameWidth ?? 0,
    height: outbound.frameHeight ?? 0,
    fps: outbound.framesPerSecond ?? 0,
    kbps: Math.round(kbps),
    encodeMs: frames ? ((outbound.totalEncodeTime ?? 0) * 1000) / frames : 0,
    limitation: outbound.qualityLimitationReason ?? 'unknown',
  };
}

function closeAll(stream: MediaStream, ...connections: RTCPeerConnection[]): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
  for (const connection of connections) {
    connection.close();
  }
}
