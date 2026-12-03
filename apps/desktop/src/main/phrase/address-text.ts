// The question before a server is pinned by its address alone (`address.ts`), in the
// app's language.

import type { Locale } from '../../shared/locale';
import type { DialogText } from '../servers/confirmation-text';
import type { AddressQuestion } from './address';

const words = {
  en: {
    message: (name: string) => `Connect to “${name}”?`,
    address: 'Address',
    identity: 'Server identity',
    advice:
      'PartyCast will remember this server’s identity from now on, and refuse it if it ever changes. Continue only if this is the address of a community you belong to.',
    connect: 'Connect',
    cancel: 'Cancel',
  },
  'pt-BR': {
    message: (name: string) => `Conectar a “${name}”?`,
    address: 'Endereço',
    identity: 'Identidade do servidor',
    advice:
      'O PartyCast vai lembrar a identidade deste servidor daqui em diante e recusá-lo se ela mudar. Continue só se este for o endereço de uma comunidade da qual você faz parte.',
    connect: 'Conectar',
    cancel: 'Cancelar',
  },
} satisfies Record<Locale, Record<string, unknown>>;

export function addressText(locale: Locale, question: AddressQuestion): DialogText {
  const w = words[locale];
  const detail = [
    `${w.address}: ${question.origin}`,
    `${w.identity}: ${question.fingerprint}`,
    '',
    w.advice,
  ];
  return {
    message: w.message(question.name),
    detail: detail.join('\n'),
    buttons: [w.connect, w.cancel],
  };
}
