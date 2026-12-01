// Attachments against a real partycast-server (ADR 0025): the owner attaches a file in the
// app and sends it; another member, from the test process, sees it in the history and
// downloads it, served as a download that cannot run; that member's own photo shows
// inline in the app, a disguised SVG only as a file, and saving goes through the main
// process to the path the save dialog gives. `mise run test:desktop-server` starts the
// server and passes the invitations.

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { joinAsMember, type RestMember } from './rest-member';
import {
  answerDialogs,
  openChannel,
  picturePath,
  removeProfile,
  temporaryProfile,
  withApp,
} from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const memberInvitation = process.env.PARTYCAST_E2E_MEMBER_INVITATION ?? '';
const PLAN = 'the plan: snacks at eight';

let profile: string;
let downloads: string;

test.beforeAll(async () => {
  for (const invitation of [ownerInvitation, memberInvitation]) {
    expect(invitation, 'run `mise run test:desktop-server`, which creates invitations').toMatch(
      /^http:\/\/localhost:\d+\/i\//,
    );
  }
  profile = await temporaryProfile();
  downloads = await mkdtemp(join(tmpdir(), 'partycast-downloads-'));
});

test.afterAll(async () => {
  await removeProfile(profile);
  await rm(downloads, { recursive: true, force: true });
});

/** Answers the next save dialogs with `path`, as if the person chose it. */
function saveTo(app: ElectronApplication, path: string): Promise<void> {
  return app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath: path,
    })) as typeof dialog.showSaveDialog;
  }, path);
}

async function joinServer(page: Page, app: ElectronApplication): Promise<void> {
  await answerDialogs(app, 1);
  await page.getByLabel('Your nickname').fill('Ana');
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await openChannel(page, 'general');
}

/** The newest message in #general that carries files, once the member's history has one. */
async function newestWithFiles(member: RestMember, general: number) {
  let found: Awaited<ReturnType<RestMember['history']>>[number] | undefined;
  await expect
    .poll(async () => {
      found = (await member.history(general)).findLast((m) => (m.attachments ?? []).length > 0);
      return found?.attachments?.length ?? 0;
    })
    .toBe(1);
  return found;
}

test('a file travels from the app to another member, and back', async () => {
  test.setTimeout(150_000);
  await withApp(
    profile,
    async (page, app) => {
      await joinServer(page, app);
      const bia = await joinAsMember(memberInvitation, 'Bia');
      const general = (await bia.channels()).find((c) => c.name === 'general')?.id ?? 0;
      await page.getByTestId('attach-input').setInputFiles({
        name: '../plan.txt',
        mimeType: 'image/png',
        buffer: Buffer.from(PLAN),
      });
      const strip = page.getByRole('list', { name: 'Files to send' });
      await expect(strip.getByText('Ready to send')).toHaveCount(1, { timeout: 15_000 });
      await page.getByRole('textbox', { name: 'Message #general' }).press('Enter');
      await expect(strip).toBeHidden();

      const sent = await newestWithFiles(bia, general);
      const [file] = sent?.attachments ?? [];
      expect(file).toMatchObject({ name: 'plan.txt', mediaType: 'text/plain' });
      const { status, headers, bytes } = await bia.download(file?.id ?? 0);
      expect(status).toBe(200);
      expect(new TextDecoder().decode(bytes)).toBe(PLAN);
      expect(headers.get('content-disposition')).toMatch(/^attachment;/);
      expect(headers.get('x-content-type-options')).toBe('nosniff');
      expect(headers.get('content-security-policy')).toContain('sandbox');

      const photo = await bia.upload(
        general,
        'photo.png',
        await readFile(picturePath('alpha.png')),
        'image/png',
      );
      const svg = await bia.upload(
        general,
        'evil.svg',
        Buffer.from('<svg onload="alert(1)"/>'),
        'image/svg+xml',
      );
      expect(svg.mediaType).toBe('application/octet-stream');
      await bia.send(general, { content: 'look', attachments: [photo.id, svg.id] });
      await expect(page.getByRole('img', { name: 'Image: photo.png' })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole('img', { name: 'Image: evil.svg' })).toHaveCount(0);

      const target = join(downloads, 'evil.svg');
      await saveTo(app, target);
      await page.getByRole('button', { name: 'Save evil.svg' }).click();
      await expect.poll(() => readFile(target, 'utf8').catch(() => '')).toContain('<svg');
    },
    [ownerInvitation.replace(/^http:/, 'partycast:')],
  );
});
