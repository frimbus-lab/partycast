// The words of the native confirmations, in the app's language. Pure, so they can be
// tested without Electron; `dialogs.ts` shows them.

import type { Locale } from '../../shared/locale';
import type {
  ForgetRequestDetails,
  JoinRequestDetails,
  LeaveRequestDetails,
} from './confirmations';
import type { ReachConfirmation } from './reach';

export interface DialogText {
  readonly message: string;
  readonly detail: string;
  /** The confirming button first, then Cancel. */
  readonly buttons: readonly [string, string];
}

const words = {
  en: {
    join: (name: string) => `Join ${name}?`,
    forget: (name: string) => `Forget ${name}?`,
    leave: (name: string) => `Leave ${name}?`,
    leaveAdvice:
      'You stop being a member of this server, and PartyCast forgets it. Your messages stay. To come back, you will need a new invitation.',
    leaveButton: 'Leave server',
    server: 'Server',
    fingerprint: 'Fingerprint',
    joinAdvice:
      "Join only communities you trust. PartyCast will remember this server's fingerprint and refuse a server that does not match it.",
    repin:
      'You recently forgot another fingerprint for this address. Join only if the host told you they reinstalled the server: otherwise someone else may control the address.',
    presented: 'The server now presents',
    forgetAdvice:
      'PartyCast will stop trusting the fingerprint above. To return, you will need an invitation. Your membership on the server is not removed.',
    forgetRisk:
      'Forget it only if the host confirms they reinstalled the server. If they did not, the new fingerprint may belong to someone else, and joining would send them your messages.',
    joinButton: 'Join',
    forgetButton: 'Forget',
    cancel: 'Cancel',
    link: 'Open this link?',
    linkHost: 'Site',
    linkAddress: 'Address',
    linkAdvice:
      'This address uses international characters, which can make one site look like another. Open it only if you expected this site.',
    openButton: 'Open',
    reach: (name: string) => `Trust ${name}?`,
    reachGiven:
      'The server presented the fingerprint you entered. PartyCast will remember this server’s identity from now on, and refuse a server at this address that does not match it.',
    reachNew:
      'PartyCast will remember this server’s identity from now on, and refuse a server at this address that does not match it. If an admin gave you a fingerprint, it must be exactly this one; if it is not, cancel: someone else may control the address.',
    reachButton: 'Trust and continue',
  },
  'pt-BR': {
    join: (name: string) => `Entrar em ${name}?`,
    forget: (name: string) => `Esquecer ${name}?`,
    leave: (name: string) => `Sair de ${name}?`,
    leaveAdvice:
      'Você deixa de ser membro deste servidor, e o PartyCast o esquece. Suas mensagens ficam. Para voltar, você vai precisar de um novo convite.',
    leaveButton: 'Sair do servidor',
    server: 'Servidor',
    fingerprint: 'Impressão digital',
    joinAdvice:
      'Entre só em comunidades em que você confia. O PartyCast vai lembrar a impressão digital deste servidor e recusar um servidor que não corresponda a ela.',
    repin:
      'Você esqueceu há pouco outra impressão digital para este endereço. Entre só se quem hospeda disse que reinstalou o servidor: caso contrário, outra pessoa pode controlar o endereço.',
    presented: 'O servidor agora apresenta',
    forgetAdvice:
      'O PartyCast vai deixar de confiar na impressão digital acima. Para voltar, você vai precisar de um convite. Sua participação no servidor não é removida.',
    forgetRisk:
      'Esqueça só se quem hospeda confirmar que reinstalou o servidor. Se não reinstalou, a nova impressão digital pode ser de outra pessoa, e entrar enviaria suas mensagens a ela.',
    joinButton: 'Entrar',
    forgetButton: 'Esquecer',
    cancel: 'Cancelar',
    link: 'Abrir este link?',
    linkHost: 'Site',
    linkAddress: 'Endereço',
    linkAdvice:
      'Este endereço usa caracteres internacionais, que podem fazer um site parecer outro. Abra só se você esperava este site.',
    openButton: 'Abrir',
    reach: (name: string) => `Confiar em ${name}?`,
    reachGiven:
      'O servidor apresentou a impressão digital que você digitou. O PartyCast vai lembrar a identidade deste servidor a partir de agora, e recusar um servidor neste endereço que não corresponda a ela.',
    reachNew:
      'O PartyCast vai lembrar a identidade deste servidor a partir de agora, e recusar um servidor neste endereço que não corresponda a ela. Se um administrador te deu uma impressão digital, ela precisa ser exatamente esta; se não for, não continue: outra pessoa pode controlar o endereço.',
    reachButton: 'Confiar e continuar',
  },
} satisfies Record<Locale, Record<string, unknown>>;

export function joinText(locale: Locale, details: JoinRequestDetails): DialogText {
  const w = words[locale];
  const lines = [
    `${w.server}: ${details.origin}`,
    `${w.fingerprint}: ${details.fingerprint}`,
    '',
    ...(details.repin ? [w.repin, ''] : []),
    w.joinAdvice,
  ];
  return {
    message: w.join(details.name),
    detail: lines.join('\n'),
    buttons: [w.joinButton, w.cancel],
  };
}

export function forgetText(
  locale: Locale,
  { server, presented }: ForgetRequestDetails,
): DialogText {
  const w = words[locale];
  const lines = [
    `${w.server}: ${server.origin}`,
    `${w.fingerprint}: ${server.fingerprint}`,
    ...(presented ? [`${w.presented}: ${presented}`, '', w.forgetRisk] : []),
    '',
    w.forgetAdvice,
  ];
  return {
    message: w.forget(server.name),
    detail: lines.join('\n'),
    buttons: [w.forgetButton, w.cancel],
  };
}

export function leaveText(locale: Locale, { server }: LeaveRequestDetails): DialogText {
  const w = words[locale];
  return {
    message: w.leave(server.name),
    detail: [`${w.server}: ${server.origin}`, '', w.leaveAdvice].join('\n'),
    buttons: [w.leaveButton, w.cancel],
  };
}

/** Before opening a link whose host is internationalized: the host as Punycode. */
export function linkText(locale: Locale, url: URL): DialogText {
  const w = words[locale];
  const lines = [
    `${w.linkHost}: ${url.hostname}`,
    `${w.linkAddress}: ${url.href}`,
    '',
    w.linkAdvice,
  ];
  return { message: w.link, detail: lines.join('\n'), buttons: [w.openButton, w.cancel] };
}

/**
 * Before trusting a server reached by its address (reach.ts): the community, its origin
 * and fingerprint, and that this fingerprint is the one an admin may have given.
 */
export function reachText(locale: Locale, details: ReachConfirmation): DialogText {
  const w = words[locale];
  const lines = [
    `${w.server}: ${details.origin}`,
    `${w.fingerprint}: ${details.fingerprint}`,
    '',
    ...(details.repin ? [w.repin, ''] : []),
    details.given ? w.reachGiven : w.reachNew,
  ];
  return {
    message: w.reach(details.name),
    detail: lines.join('\n'),
    buttons: [w.reachButton, w.cancel],
  };
}
