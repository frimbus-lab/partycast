// The words of the step-up confirmation, in the app's language. Pure, so they can be
// tested without Electron; `dialogs.ts` shows them.

import type { Locale } from '../../shared/locale';
import { phraseText } from '../phrase/text';
import type { DialogText } from '../servers/confirmation-text';
import type { StepUpQuestion } from './step-up';

const words = {
  en: {
    unnamed: 'an unnamed device',
    thisDevice: 'this device',
    revoke: (device: string) => `Sign out ${device}?`,
    signOut: 'Sign out this device?',
    rename: (device: string, label: string) => `Rename ${device} to “${label}”?`,
    device: 'Device',
    servers: 'Servers',
    revokeAdvice:
      'The device can no longer use these servers until it is linked again. A server that cannot be reached now is told when it comes back; until then, the device can still use it.',
    signOutAdvice:
      'This device stops using these servers, and PartyCast forgets them here. Your other devices keep them.',
    renameAdvice: 'The new name is sent to these servers, so their moderators can see it.',
    link: (device: string) => `Share your servers with ${device}?`,
    newDevice: 'the new device',
    linkAdvice:
      'The new device becomes you on these servers: it can read and send messages as you, and it receives your settings. Revoke it from the Devices list if you did not expect this.',
    linkButton: 'Share',
    share: (server: string) => `Add your other devices to ${server} too?`,
    devices: 'Devices',
    shareAdvice:
      'Each of these devices receives an invitation, sealed so only it can read it, and joins the server as you the next time it is online.',
    notNow: 'Not now',
    revokeButton: 'Sign out',
    renameButton: 'Rename',
    cancel: 'Cancel',
  },
  'pt-BR': {
    unnamed: 'um dispositivo sem nome',
    thisDevice: 'este dispositivo',
    revoke: (device: string) => `Desconectar ${device}?`,
    signOut: 'Desconectar este dispositivo?',
    rename: (device: string, label: string) => `Renomear ${device} para “${label}”?`,
    device: 'Dispositivo',
    servers: 'Servidores',
    revokeAdvice:
      'O dispositivo não poderá mais usar estes servidores até ser vinculado de novo. Um servidor que não responde agora fica sabendo quando voltar; até lá, o dispositivo ainda pode usá-lo.',
    signOutAdvice:
      'Este dispositivo deixa de usar estes servidores, e o PartyCast os esquece aqui. Seus outros dispositivos continuam com eles.',
    renameAdvice: 'O novo nome é enviado a estes servidores, e a moderação deles pode vê-lo.',
    link: (device: string) => `Compartilhar seus servidores com ${device}?`,
    newDevice: 'o novo dispositivo',
    linkAdvice:
      'O novo dispositivo passa a ser você nestes servidores: pode ler e enviar mensagens em seu nome, e recebe suas configurações. Desconecte-o na lista de dispositivos se você não esperava isto.',
    linkButton: 'Compartilhar',
    share: (server: string) => `Adicionar seus outros dispositivos a ${server} também?`,
    devices: 'Dispositivos',
    shareAdvice:
      'Cada um destes dispositivos recebe um convite, selado para que só ele possa lê-lo, e entra no servidor como você na próxima vez que estiver on-line.',
    notNow: 'Agora não',
    revokeButton: 'Desconectar',
    renameButton: 'Renomear',
    cancel: 'Cancelar',
  },
} satisfies Record<Locale, Record<string, unknown>>;

export function stepUpText(locale: Locale, question: StepUpQuestion): DialogText {
  const w = words[locale];
  if (question.action === 'recoveryPhrase') {
    return phraseText(locale, question.question);
  }
  if (question.action === 'shareServer') {
    return shareText(w, question.server, question.devices);
  }
  const named = question.device === null ? null : `“${question.device}”`;
  if (question.action === 'deviceInvitation') {
    return linkText(w, named, question.servers);
  }
  const device = named ?? (question.current ? w.thisDevice : w.unnamed);
  const facts = [`${w.device}: ${named ?? device}`, `${w.servers}: ${question.servers.join(', ')}`];
  if (question.action === 'renameDevice') {
    return {
      message: w.rename(device, question.label),
      detail: [...facts, '', w.renameAdvice].join('\n'),
      buttons: [w.renameButton, w.cancel],
    };
  }
  return {
    message: question.current ? w.signOut : w.revoke(device),
    detail: [...facts, '', question.current ? w.signOutAdvice : w.revokeAdvice].join('\n'),
    buttons: [w.revokeButton, w.cancel],
  };
}

function linkText(
  w: (typeof words)[Locale],
  named: string | null,
  servers: readonly string[],
): DialogText {
  const facts = [`${w.device}: ${named ?? w.unnamed}`, `${w.servers}: ${servers.join(', ')}`];
  return {
    message: w.link(named ?? w.newDevice),
    detail: [...facts, '', w.linkAdvice].join('\n'),
    buttons: [w.linkButton, w.cancel],
  };
}

function shareText(
  w: (typeof words)[Locale],
  server: string,
  devices: readonly (string | null)[],
): DialogText {
  const names = devices.map((device) => (device === null ? w.unnamed : `“${device}”`));
  return {
    message: w.share(`“${server}”`),
    detail: [`${w.devices}: ${names.join(', ')}`, '', w.shareAdvice].join('\n'),
    buttons: [w.linkButton, w.notNow],
  };
}
