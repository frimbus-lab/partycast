// The words of the native question before a recovery link is redeemed, in the app's
// language. Pure, so it can be tested without Electron; `dialogs.ts` shows it.

import type { Locale } from '../../shared/locale';
import type { DialogText } from '../servers/confirmation-text';

/** What the person is asked before this device joins the member a link recovers. */
export interface RecoveryQuestion {
  /** The community's name, as its discovery document states it. */
  readonly name: string;
  readonly origin: string;
  readonly fingerprint: string;
}

const words = {
  en: {
    recover: (name: string) => `Recover your membership of ${name}?`,
    server: 'Server',
    fingerprint: 'Fingerprint',
    advice:
      'This device becomes one of the member’s devices, with their nickname, role and history. The admin who made the link chose whether their other devices are signed out. Continue only if an admin of this community sent you this link because you lost your devices.',
    recoverButton: 'Recover',
    cancel: 'Cancel',
  },
  'pt-BR': {
    recover: (name: string) => `Recuperar sua participação em ${name}?`,
    server: 'Servidor',
    fingerprint: 'Impressão digital',
    advice:
      'Este dispositivo passa a ser um dos dispositivos do membro, com o apelido, o papel e o histórico dele. Quem administra e criou o link escolheu se os outros dispositivos dele são desconectados. Continue só se alguém da administração desta comunidade enviou este link porque você perdeu seus dispositivos.',
    recoverButton: 'Recuperar',
    cancel: 'Cancelar',
  },
} satisfies Record<Locale, Record<string, unknown>>;

export function recoveryText(locale: Locale, question: RecoveryQuestion): DialogText {
  const w = words[locale];
  const lines = [
    `${w.server}: ${question.origin}`,
    `${w.fingerprint}: ${question.fingerprint}`,
    '',
    w.advice,
  ];
  return {
    message: w.recover(question.name),
    detail: lines.join('\n'),
    buttons: [w.recoverButton, w.cancel],
  };
}
