// The words of linking's native dialogs, in the app's language: the comparison of the
// six digits, and the question a new device asks before it connects to a relay. Pure, so
// they can be tested without Electron; `dialogs.ts` shows them.

import type { Locale } from '../../shared/locale';
import type { DialogText } from '../servers/confirmation-text';
import type { ComparisonQuestion } from './comparison';

/** What a new device asks before it connects to the relay a typed code names. */
export interface JoinRelayQuestion {
  /** The relay's community name, as its discovery document states it, unverified. */
  readonly name: string;
  readonly origin: string;
  readonly fingerprint: string;
}

const words = {
  en: {
    compareHost: (digits: string) => `Does the new device show ${digits}?`,
    compareGuest: (digits: string) => `Does your other device show ${digits}?`,
    relay: 'Through',
    hostAdvice:
      'Compare the six digits with the other screen. If they match, you will be asked next to share your servers with the new device. If they differ, someone may be trying to intercept the link: choose “They differ”.',
    guestAdvice:
      'Compare the six digits with your other device. If they match, this computer receives your servers and settings from it. If they differ, someone may be trying to intercept the link: choose “They differ”.',
    match: 'They match',
    differ: 'They differ',
    join: (name: string) => `Link this computer through ${name}?`,
    server: 'Server',
    fingerprint: 'Fingerprint',
    joinAdvice:
      'Continue only if you started linking on your other device and it shows this code. Nothing is shared until both screens show the same six digits and you confirm on each.',
    joinButton: 'Continue',
    cancel: 'Cancel',
  },
  'pt-BR': {
    compareHost: (digits: string) => `O novo dispositivo mostra ${digits}?`,
    compareGuest: (digits: string) => `Seu outro dispositivo mostra ${digits}?`,
    relay: 'Por meio de',
    hostAdvice:
      'Compare os seis dígitos com a outra tela. Se forem iguais, você vai confirmar em seguida o compartilhamento dos seus servidores com o novo dispositivo. Se forem diferentes, alguém pode estar tentando interceptar a vinculação: escolha “São diferentes”.',
    guestAdvice:
      'Compare os seis dígitos com seu outro dispositivo. Se forem iguais, este computador recebe dele seus servidores e configurações. Se forem diferentes, alguém pode estar tentando interceptar a vinculação: escolha “São diferentes”.',
    match: 'São iguais',
    differ: 'São diferentes',
    join: (name: string) => `Vincular este computador por meio de ${name}?`,
    server: 'Servidor',
    fingerprint: 'Impressão digital',
    joinAdvice:
      'Continue só se você começou a vinculação no seu outro dispositivo e ele mostra este código. Nada é compartilhado até as duas telas mostrarem os mesmos seis dígitos e você confirmar em cada uma.',
    joinButton: 'Continuar',
    cancel: 'Cancelar',
  },
} satisfies Record<Locale, Record<string, unknown>>;

export function comparisonText(locale: Locale, question: ComparisonQuestion): DialogText {
  const w = words[locale];
  const host = question.role === 'host';
  return {
    message: host ? w.compareHost(question.digits) : w.compareGuest(question.digits),
    detail: [`${w.relay}: ${question.relay}`, '', host ? w.hostAdvice : w.guestAdvice].join('\n'),
    buttons: [w.match, w.differ],
  };
}

export function joinRelayText(locale: Locale, question: JoinRelayQuestion): DialogText {
  const w = words[locale];
  const lines = [
    `${w.server}: ${question.origin}`,
    `${w.fingerprint}: ${question.fingerprint}`,
    '',
    w.joinAdvice,
  ];
  return {
    message: w.join(question.name),
    detail: lines.join('\n'),
    buttons: [w.joinButton, w.cancel],
  };
}
