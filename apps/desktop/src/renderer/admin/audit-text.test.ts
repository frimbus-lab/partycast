import type { AuditEntry } from '@partycast/protocol';
import { build, type Overrides } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/translate';
import { initialState } from '../store/server-state';
import { describeEntry } from './audit-text';

const state = {
  ...initialState,
  members: new Map([
    [1, build('Member', { id: 1, nickname: 'Ana' })],
    [2, build('Member', { id: 2, nickname: 'Bruno' })],
  ]),
};

/** An entry by Ana unless `fields` say otherwise; `undefined` leaves a field out. */
const entry = (fields: Overrides<AuditEntry>) =>
  build('AuditEntry', { actorId: 1, targetId: undefined, ...fields });

describe('describeEntry (chat.md §4)', () => {
  const { t } = createTranslator('en');

  it.each([
    [{ action: 'memberJoined', actorId: 2, detail: 'member' }, 'Bruno joined as Member'],
    [{ action: 'roleChanged', targetId: 2, detail: 'moderator' }, 'Ana made Bruno Moderator'],
    [{ action: 'invitationCreated', detail: 'admin' }, 'Ana created an invitation for Admin'],
    [{ action: 'invitationRevoked', targetId: 4 }, 'Ana revoked an invitation'],
    [{ action: 'channelCreated', detail: 'clips' }, 'Ana created #clips'],
    [{ action: 'channelUpdated', detail: 'replays' }, 'Ana renamed or moved #replays'],
    [{ action: 'channelDeleted', detail: 'old' }, 'Ana deleted #old'],
    [{ action: 'messageDeleted', detail: '2' }, 'Ana deleted a message by Bruno'],
    [{ action: 'memberRenamed', detail: 'Aninha' }, 'Ana changed their nickname from Aninha'],
    [
      { action: 'recoveryLinkCreated', targetId: 2, detail: '3' },
      'Ana created a recovery link for Bruno',
    ],
    [
      { action: 'recoveryLinkRevoked', targetId: 2, detail: '3' },
      'Ana revoked a recovery link for Bruno',
    ],
    [
      { action: 'memberRecovered', actorId: 2, targetId: 2, detail: 'link' },
      'Bruno recovered their membership with a recovery link',
    ],
    [
      { action: 'memberRecovered', actorId: 2, targetId: 2, detail: 'phrase' },
      'Bruno recovered their membership with their recovery phrase',
    ],
    [
      { action: 'deviceAdded', actorId: 2, targetId: 2, detail: 'recoveryLink' },
      'Bruno added a device',
    ],
    [{ action: 'deviceRevoked', targetId: 2, detail: '4' }, 'Ana signed out a device of Bruno'],
    [{ action: 'memberKicked', detail: 'Caio' }, 'Ana kicked Caio'],
    [{ action: 'memberBanned', detail: 'Caio' }, 'Ana banned Caio'],
    [{ action: 'memberUnbanned', detail: 'Caio' }, 'Ana lifted the ban on Caio'],
    [{ action: 'memberLeft', actorId: 2, detail: 'Caio' }, 'Caio left the server'],
    [{ action: 'serverUpdated', detail: 'welcomeChannel' }, 'Ana changed the welcome channel'],
    [{ action: 'serverUpdated', detail: 'icon' }, 'Ana changed the server\u2019s icon'],
    [{ action: 'channelDeleted', detail: undefined }, 'Ana deleted #'],
    [{ action: 'attachmentDeleted', detail: '2' }, 'Ana removed a file from a message by Bruno'],
    [
      { action: 'passwordSet', detail: 'newMember' },
      'Ana set the server password; people who join with it become New member',
    ],
    [{ action: 'passwordRemoved' }, 'Ana removed the server password'],
    [
      { action: 'recoveryChangeRequested', actorId: 2, targetId: 2, detail: 'set' },
      'Bruno asked to set a recovery phrase',
    ],
    [
      { action: 'recoveryChangeRequested', actorId: 2, targetId: 2, detail: 'replace' },
      'Bruno asked to replace their recovery phrase',
    ],
    [
      { action: 'recoveryChangeRequested', actorId: 2, targetId: 2, detail: 'remove' },
      'Bruno asked to remove their recovery phrase',
    ],
    [
      { action: 'recoveryChangeRequested', actorId: 2, targetId: 2, detail: 'constructor' },
      'Bruno asked to set a recovery phrase',
    ],
    [{ action: 'recoverySet', actorId: 2, targetId: 2 }, 'Bruno set a recovery phrase'],
    [
      { action: 'recoveryApproved', actorId: 2, targetId: 2 },
      'Bruno approved their new recovery phrase from another device',
    ],
    [
      { action: 'recoveryReplaced', actorId: 2, targetId: 2 },
      'Bruno replaced their recovery phrase',
    ],
    [{ action: 'recoveryRemoved', actorId: 2, targetId: 2 }, 'Bruno removed their recovery phrase'],
    [{ action: 'recoveryRemoved', targetId: 2 }, 'Ana removed Bruno’s recovery phrase'],
    [
      { action: 'watchLinkCreated', targetId: 5 },
      'Ana invited guests to watch their screen share in a browser',
    ],
    [
      { action: 'watchLinkEnded', targetId: 5, detail: 'ended' },
      'Ana ended their link to watch in a browser',
    ],
    [
      { action: 'watchLinkEnded', actorId: undefined, targetId: 5, detail: 'expired' },
      'A link to watch in a browser ended',
    ],
  ] as const)('says what %o did', (fields, sentence) => {
    expect(describeEntry(t, state, entry(fields))).toBe(sentence);
  });

  it('names the host or a former member as someone, a gone target as a former member, and a role from a newer server as unknown', () => {
    const changed = entry({ action: 'roleChanged', actorId: undefined, targetId: 9, detail: 'x' });
    expect(describeEntry(t, state, changed)).toBe('Someone made former member Unknown role');
  });

  it('names a removed actor by the nickname the server kept for them', () => {
    const kick = entry({
      action: 'memberKicked',
      actorId: 7,
      actorNickname: 'Former Mod',
      detail: 'Caio',
    });
    expect(describeEntry(t, state, kick)).toBe('Former Mod kicked Caio');
    const renamed = entry({
      action: 'memberRenamed',
      actorId: 1,
      actorNickname: 'Old',
      detail: 'x',
    });
    expect(describeEntry(t, state, renamed)).toBe('Ana changed their nickname from x');
  });

  it('reads an action from a newer server as unknown, in Brazilian Portuguese too', () => {
    const newer = entry({ action: 'serverRenamed' as never });
    expect(describeEntry(t, state, newer)).toBe(
      'Ana made a change this version of PartyCast does not know',
    );
    const pt = createTranslator('pt-BR').t;
    expect(describeEntry(pt, state, entry({ action: 'channelCreated', detail: 'clipes' }))).toBe(
      'Ana criou #clipes',
    );
  });
});
