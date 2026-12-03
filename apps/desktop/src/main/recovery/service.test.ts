// Recovering a membership with a recovery link (joining §5, ADR 0034) on a fake server
// that redeems codes as the specification says.

import { formatRecoveryLink } from '@partycast/identity';
import { describe, expect, it } from 'vitest';
import { RateLimit } from '../servers/rate-limit';
import { FakeServer } from '../test-support/fake-server';
import { serviceFor } from '../test-support/service';
import { RecoveryLinks } from './links';
import { RecoveryService } from './service';
import type { RecoveryQuestion } from './text';

const ORIGIN = 'https://amigos.example.com';

/** A server whose member 1 joined from another device, and a recovery link for them. */
async function community() {
  const server = new FakeServer(ORIGIN);
  const ana = await serviceFor(server);
  ana.opened.add(ana.link);
  await ana.service.join(ana.link, 'Ana');
  const code = server.linking.recoveryCode(1);
  const link = formatRecoveryLink({ origin: ORIGIN, code, fingerprint: server.fingerprint });
  return { server, link, ana };
}

/** A new device with the recovery service; `answer` is the native question's. */
async function device(server: FakeServer, answer = true) {
  return withRecovery(await serviceFor(server), answer);
}

function withRecovery(context: Awaited<ReturnType<typeof serviceFor>>, answer = true) {
  const links = new RecoveryLinks(() => undefined);
  const asked: RecoveryQuestion[] = [];
  const recovery = new RecoveryService({
    links,
    servers: context.service,
    network: context.service.network,
    confirm: (question) => {
      asked.push(question);
      return Promise.resolve(answer);
    },
    inspectLimit: new RateLimit(2, 60_000),
  });
  return { ...context, links, asked, recovery };
}

describe('RecoveryService.inspect', () => {
  it('names the community and signs nothing', async () => {
    const { server, link } = await community();
    const phone = await device(server);
    const handle = phone.links.open(link) ?? '';
    const sessions = server.received.session.length;
    expect(await phone.recovery.inspect(handle)).toEqual({
      ok: true,
      value: {
        origin: ORIGIN,
        fingerprint: server.fingerprint,
        name: server.name,
        joined: false,
        pinnedFingerprint: null,
        supported: true,
      },
    });
    expect(server.received.session).toHaveLength(sessions);
  });

  it('says when the server cannot take recovery links, or the handle is unknown', async () => {
    const { server, link } = await community();
    const phone = await device(server);
    server.recoveryLinksFeature = false;
    const preview = await phone.recovery.inspect(phone.links.open(link) ?? '');
    expect(preview).toMatchObject({ ok: true, value: { supported: false } });
    expect(await phone.recovery.inspect('nothing')).toEqual({ ok: false, reason: 'invalid_link' });
  });

  it('refuses a server whose key is not the link’s, and limits how often it asks', async () => {
    const { server, link } = await community();
    const phone = await device(server);
    phone.reinstall(new FakeServer(ORIGIN));
    const handle = phone.links.open(link) ?? '';
    expect(await phone.recovery.inspect(handle)).toEqual({
      ok: false,
      reason: 'fingerprint_mismatch',
    });
    await phone.recovery.inspect(handle);
    expect(await phone.recovery.inspect(handle)).toEqual({ ok: false, reason: 'rate_limited' });
  });
});

describe('RecoveryService.redeem', () => {
  it('asks, then joins the member with this device’s label, and forgets the link', async () => {
    const { server, link } = await community();
    const phone = await device(server);
    const handle = phone.links.open(link) ?? '';
    const recovered = await phone.recovery.redeem(handle, 'Phone');
    expect(recovered).toMatchObject({
      ok: true,
      value: { already: false, session: { member: { id: 1 } } },
    });
    expect(phone.asked).toEqual([
      { name: server.name, origin: ORIGIN, fingerprint: server.fingerprint },
    ]);
    expect(server.received.session.at(-1)).toMatchObject({ label: 'Phone', enroll: {} });
    expect(phone.registry.get(ORIGIN)).toMatchObject({ fingerprint: server.fingerprint });
    expect(phone.links.get(handle)).toBeUndefined();
  });

  it('sends nothing when the person declines, and keeps the link', async () => {
    const { server, link } = await community();
    const phone = await device(server, false);
    const handle = phone.links.open(link) ?? '';
    const sessions = server.received.session.length;
    expect(await phone.recovery.redeem(handle, 'Phone')).toEqual({
      ok: false,
      reason: 'cancelled',
    });
    expect(server.received.session).toHaveLength(sessions);
    expect(phone.links.get(handle)).toBeDefined();
  });

  it('refuses a used link and forgets it', async () => {
    const { server, link } = await community();
    const first = await device(server);
    await first.recovery.redeem(first.links.open(link) ?? '', null);
    const second = await device(server);
    const handle = second.links.open(link) ?? '';
    expect(await second.recovery.redeem(handle, null)).toEqual({
      ok: false,
      reason: 'invitation_invalid',
    });
    expect(second.links.get(handle)).toBeUndefined();
  });

  it('signs a device of the member in, says so, and leaves the link unused', async () => {
    const { server, link, ana } = await community();
    const laptop = withRecovery(ana);
    const again = await laptop.recovery.redeem(laptop.links.open(link) ?? '', 'Laptop');
    expect(again).toMatchObject({ ok: true, value: { already: true } });
    const phone = await device(server);
    const used = await phone.recovery.redeem(phone.links.open(link) ?? '', null);
    expect(used).toMatchObject({ ok: true, value: { already: false } });
  });

  it('refuses a device of another member with key_in_use', async () => {
    const { server, link } = await community();
    const bruno = await device(server);
    server.invitations.add('second');
    bruno.opened.add(bruno.link.replace('/welcome#', '/second#'));
    await bruno.service.join(bruno.link.replace('/welcome#', '/second#'), 'Bruno');
    const result = await bruno.recovery.redeem(bruno.links.open(link) ?? '', null);
    expect(result).toEqual({ ok: false, reason: 'key_in_use' });
  });

  it('refuses before asking: a server without the feature, a pin conflict, an unknown handle', async () => {
    const { server, link } = await community();
    const phone = await device(server);
    const handle = phone.links.open(link) ?? '';
    server.recoveryLinksFeature = false;
    expect(await phone.recovery.redeem(handle, null)).toEqual({
      ok: false,
      reason: 'feature_disabled',
    });
    const other = new FakeServer(ORIGIN);
    await phone.registry.save({
      origin: ORIGIN,
      fingerprint: other.fingerprint,
      key: other.key,
      name: 'Old',
      addedAt: 0,
    });
    expect(await phone.recovery.redeem(handle, null)).toEqual({
      ok: false,
      reason: 'pin_conflict',
    });
    expect(await phone.recovery.redeem('nothing', null)).toEqual({
      ok: false,
      reason: 'invalid_link',
    });
    expect(phone.asked).toEqual([]);
  });
});
