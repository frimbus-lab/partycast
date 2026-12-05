// What background blur bundles (ADR 0037): the model is the one its provenance records,
// byte for byte, and the MediaPipe build has no code that reaches a remote host, such as
// the usage metrics 1.x sends to Google.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const MODEL = join('src', 'renderer', 'voice', 'blur', 'model');
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

describe('the background blur assets', () => {
  it('bundle the model whose hash its provenance and notice record', () => {
    const hash = sha256(join(MODEL, 'selfie_segmenter_landscape.tflite'));
    expect(readFileSync(join(MODEL, 'PROVENANCE.md'), 'utf8')).toContain(`\`${hash}\``);
    expect(readFileSync(join(MODEL, 'NOTICE.txt'), 'utf8')).toContain(hash);
  });

  it('bundle a MediaPipe build below 1.0 that names no remote host', () => {
    const directory = join('node_modules', '@mediapipe', 'tasks-vision');
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    expect(manifest.version).toMatch(/^0\./);
    const bundle = readFileSync(join(directory, 'vision_bundle.mjs'), 'utf8');
    expect(bundle.match(/https?:\/\/[a-z0-9.-]+/gi) ?? []).toEqual([]);
  });
});
