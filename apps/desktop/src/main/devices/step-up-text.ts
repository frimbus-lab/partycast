// The words of the step-up confirmation, in the app's language. Pure, so they can be
// tested without Electron; `dialogs.ts` shows them.

import type { Locale } from '../../shared/locale';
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
    revokeButton: 'Desconectar',
    renameButton: 'Renomear',
    cancel: 'Cancelar',
  },
} satisfies Record<Locale, Record<string, unknown>>;

export function stepUpText(locale: Locale, question: StepUpQuestion): DialogText {
  const w = words[locale];
  const named = question.device === null ? null : `“${question.device}”`;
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
