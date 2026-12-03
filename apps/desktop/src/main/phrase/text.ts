// The words of the recovery phrase's native confirmations, in the app's language. Pure, so
// they can be tested without Electron; `dialogs.ts` shows them, through the step-up
// service when a proof follows. They name the action and the servers, never a word.

import type { Locale } from '../../shared/locale';
import type { DialogText } from '../servers/confirmation-text';

export type PhraseQuestion =
  /** Registers a new phrase on `servers`; a replacement waits seven days there. */
  | { readonly kind: 'commit'; readonly replacing: boolean; readonly servers: readonly string[] }
  /** Replaces the phrase at once, proving the current one, which the person typed. */
  | { readonly kind: 'replaceNow'; readonly servers: readonly string[] }
  | { readonly kind: 'remove'; readonly servers: readonly string[] }
  /** Trusts the change another device made, and approves it on `approve`, if any. */
  | {
      readonly kind: 'trustChange';
      readonly device: string | null;
      readonly removal: boolean;
      readonly approve: readonly string[];
    }
  /** Approves the first phrase another device asked for, on `servers`. */
  | { readonly kind: 'approve'; readonly servers: readonly string[] }
  | { readonly kind: 'cancel'; readonly servers: readonly string[] };

const words = {
  en: {
    servers: 'Servers',
    unnamed: 'another of your devices',
    commit: 'Make this your recovery phrase?',
    replace: 'Replace your recovery phrase?',
    commitAdvice:
      'Each server keeps a fingerprint of the phrase, never the words. Where a server waits, the phrase starts working there in seven days, or sooner if another of your devices approves it.',
    replaceAdvice:
      'Without your current phrase, each server waits seven days before the new one replaces it, and your other devices can cancel it meanwhile.',
    replaceNow: 'Replace your recovery phrase now?',
    replaceNowAdvice:
      'You typed your current phrase, so each server replaces it at once. The old words stop working.',
    remove: 'Remove your recovery phrase?',
    removeAdvice:
      'Each server removes it in seven days. Until then your other devices can cancel this, and the old words still work.',
    trust: (device: string) => `Trust the recovery phrase ${device} made?`,
    trustRemoval: (device: string) => `Accept that ${device} removed your recovery phrase?`,
    trustAdvice:
      'Confirm only if you made this change yourself. If you did not, choose Not now and sign that device out: its change is dropped.',
    approveAlso: 'This device also approves it on',
    approve: 'Approve your new recovery phrase?',
    approveAdvice:
      'Another of your devices made it. Approve only if you did that yourself; otherwise sign that device out.',
    cancel: 'Cancel the change to your recovery phrase?',
    cancelAdvice: 'Your phrase stays as it is on these servers.',
    confirm: 'Confirm',
    trustButton: 'Trust',
    approveButton: 'Approve',
    removeButton: 'Remove',
    cancelButton: 'Cancel the change',
    notNow: 'Not now',
    back: 'Cancel',
  },
  'pt-BR': {
    servers: 'Servidores',
    unnamed: 'outro dispositivo seu',
    commit: 'Usar esta como sua frase de recuperação?',
    replace: 'Substituir sua frase de recuperação?',
    commitAdvice:
      'Cada servidor guarda uma impressão da frase, nunca as palavras. Onde um servidor espera, a frase passa a valer lá em sete dias, ou antes se outro dispositivo seu aprovar.',
    replaceAdvice:
      'Sem a frase atual, cada servidor espera sete dias antes de trocá-la pela nova, e seus outros dispositivos podem cancelar nesse meio-tempo.',
    replaceNow: 'Substituir sua frase de recuperação agora?',
    replaceNowAdvice:
      'Você digitou a frase atual, então cada servidor a troca na hora. As palavras antigas deixam de valer.',
    remove: 'Remover sua frase de recuperação?',
    removeAdvice:
      'Cada servidor a remove em sete dias. Até lá, seus outros dispositivos podem cancelar, e as palavras antigas ainda valem.',
    trust: (device: string) => `Confiar na frase de recuperação que ${device} criou?`,
    trustRemoval: (device: string) => `Aceitar que ${device} removeu sua frase de recuperação?`,
    trustAdvice:
      'Confirme só se foi você que fez esta mudança. Se não foi, escolha Agora não e desconecte aquele dispositivo: a mudança dele é descartada.',
    approveAlso: 'Este dispositivo também a aprova em',
    approve: 'Aprovar sua nova frase de recuperação?',
    approveAdvice:
      'Outro dispositivo seu a criou. Aprove só se foi você; se não, desconecte aquele dispositivo.',
    cancel: 'Cancelar a mudança na sua frase de recuperação?',
    cancelAdvice: 'Sua frase continua como está nestes servidores.',
    confirm: 'Confirmar',
    trustButton: 'Confiar',
    approveButton: 'Aprovar',
    removeButton: 'Remover',
    cancelButton: 'Cancelar a mudança',
    notNow: 'Agora não',
    back: 'Cancelar',
  },
} satisfies Record<Locale, Record<string, unknown>>;

type Words = (typeof words)[Locale];

type Texts = {
  readonly [K in PhraseQuestion['kind']]: (
    w: Words,
    question: Extract<PhraseQuestion, { kind: K }>,
  ) => DialogText;
};

const TEXTS: Texts = {
  commit: (w, q) => commitText(w, q.replacing, q.servers),
  replaceNow: (w, q) =>
    text(w.replaceNow, [list(w, q.servers), '', w.replaceNowAdvice], w.confirm, w.back),
  remove: (w, q) =>
    text(w.remove, [list(w, q.servers), '', w.removeAdvice], w.removeButton, w.back),
  trustChange: (w, q) => trustText(w, q),
  approve: (w, q) =>
    text(w.approve, [list(w, q.servers), '', w.approveAdvice], w.approveButton, w.notNow),
  cancel: (w, q) =>
    text(w.cancel, [list(w, q.servers), '', w.cancelAdvice], w.cancelButton, w.notNow),
};

export function phraseText(locale: Locale, question: PhraseQuestion): DialogText {
  const make = TEXTS[question.kind] as (w: Words, q: PhraseQuestion) => DialogText;
  return make(words[locale], question);
}

function commitText(w: Words, replacing: boolean, servers: readonly string[]): DialogText {
  const detail = [list(w, servers), '', replacing ? w.replaceAdvice : w.commitAdvice];
  return text(replacing ? w.replace : w.commit, detail, w.confirm, w.back);
}

function trustText(w: Words, question: Extract<PhraseQuestion, { kind: 'trustChange' }>) {
  const device = question.device === null ? w.unnamed : `“${question.device}”`;
  const message = question.removal ? w.trustRemoval(device) : w.trust(device);
  const approve =
    question.approve.length > 0 ? [`${w.approveAlso}: ${question.approve.join(', ')}`, ''] : [];
  return text(message, [...approve, w.trustAdvice], w.trustButton, w.notNow);
}

function list(w: Words, servers: readonly string[]): string {
  return `${w.servers}: ${servers.join(', ')}`;
}

function text(
  message: string,
  detail: readonly string[],
  confirm: string,
  cancel: string,
): DialogText {
  return { message, detail: detail.join('\n'), buttons: [confirm, cancel] };
}
