// Mensagens em português do Brasil sobre entrar e continuar num servidor: os dispositivos
// de um membro, remover a frase de recuperação de um membro e o acesso ao servidor.

import type { Dictionary } from './types';

export const accessPtBR: Pick<
  Dictionary,
  'memberDevices' | 'memberPhrase' | 'joinAddress' | 'password' | 'access'
> = {
  memberDevices: {
    menuLabel: 'Dispositivos de {name}',
    title: 'Dispositivos de {name}',
    lede: 'Os dispositivos conectados como {name} neste servidor. Revogar um o desconecta deste servidor na hora.',
    loading: 'Carregando os dispositivos de {name}…',
    failed: 'Não foi possível carregar os dispositivos de {name}. {reason}',
    none: '{name} não tem dispositivos neste servidor. Pode voltar com a frase de recuperação ou com um link de recuperação de um administrador.',
    unnamed: 'Dispositivo sem nome',
    via: {
      join: 'Entrou com ele',
      device: 'Vinculado a partir de outro dispositivo',
      recoveryLink: 'Adicionado por um link de recuperação',
      recoveryPhrase: 'Adicionado com a frase de recuperação',
      unknown: 'Adicionado antes de os dispositivos serem registrados',
    },
    added: 'adicionado em {date}',
    revoke: 'Revogar',
    revokeLabel: 'Revogar {device} de {name}',
    revokeTitle: 'Revogar {device}?',
    revokeBody:
      '{device} é desconectado de {community} na hora e não pode usá-lo de novo, a menos que {name} o vincule outra vez. Os outros dispositivos de {name} continuam conectados.',
    revokeLastBody:
      '{device} é o último dispositivo de {name} aqui. Revogá-lo desconecta {name} de {community} em todo lugar, sem removê-lo. Para voltar, vai precisar da frase de recuperação ou de um link de recuperação de um administrador.',
    revoking: 'Revogando…',
    revokeFailed: '{device} não foi revogado. {reason}',
    revoked: '{device} foi desconectado. A lista mostra agora os dispositivos de {name}.',
    done: 'Pronto',
  },
  memberPhrase: {
    menuLabel: 'Remover a frase de recuperação de {name}',
    title: 'Remover a frase de recuperação de {name}?',
    body: 'Se {name} tiver uma frase de recuperação neste servidor, ela deixa de funcionar aqui na hora: essas palavras não devolvem mais a participação em {community}. Uma mudança na frase que esteja esperando também é cancelada.',
    after: '{name} pode criar uma frase nova a partir de um dos seus dispositivos.',
    unknown:
      'O PartyCast não tem como saber se {name} tem uma frase: o servidor responde igual nos dois casos.',
    remove: 'Remover frase',
    removing: 'Removendo…',
    failed: 'A frase de recuperação de {name} não foi removida. {reason}',
    removed: '{name} não tem mais frase de recuperação neste servidor.',
  },
  joinAddress: {
    offer: 'Entrar com o endereço do servidor',
    offerHint:
      'Sem convite? Se a comunidade compartilha uma senha, ou deixa as pessoas pedirem para entrar, o endereço basta.',
    eyebrow: 'Entrar pelo endereço',
    title: 'Entrar com um endereço',
    lede: 'Digite o endereço do servidor como um administrador te passou.',
    address: 'Endereço do servidor',
    addressHint: 'Por exemplo amigos.example.com.',
    addressNeeded: 'Digite primeiro o endereço do servidor.',
    fingerprint: 'Impressão digital (opcional)',
    fingerprintHint:
      'Se um administrador te passou a impressão digital do servidor, que começa com pc1-, cole aqui. Sem ela, o PartyCast mostra a impressão digital para você conferir antes de confiar no servidor.',
    submit: 'Continuar',
    reaching: 'Contatando o servidor…',
    back: 'Voltar',
    password: 'Senha do servidor',
    passwordHint:
      'A senha que a comunidade compartilha. Peça a um administrador se você não tiver.',
    passwordOrRequestHint:
      'Se você tem a senha da comunidade, digite. Deixe em branco para pedir para entrar.',
    passwordNeeded: 'Digite a senha do servidor.',
    request:
      'Você entra como membro novo: até um moderador aprovar, você vê só o canal de boas-vindas.',
    invitationOnly:
      '{community} aceita só convites, então o endereço não basta. Peça um link de convite a um administrador.',
    useInvitation: 'Usar um link de convite',
    needsInvitation:
      '{community} não aceita pedidos para entrar agora. Peça a senha ou um link de convite a um administrador.',
    passwordWrong:
      'Essa senha não está certa. Confira com um administrador: depois de algumas tentativas erradas, o servidor faz você esperar.',
    busy: 'O servidor está verificando outras senhas agora. Tente de novo em {time}.',
    limited: 'Tentativas demais de entrar a partir da sua rede. Tente de novo em {time}.',
    seconds: { one: '{count} segundo', other: '{count} segundos' },
    minutes: { one: '{count} minuto', other: '{count} minutos' },
    hours: { one: '{count} hora', other: '{count} horas' },
  },
  password: {
    show: 'Mostrar',
    showLabel: 'Mostrar senha',
  },
  access: {
    lede: 'Quem pode entrar em {community}, e como.',
    ways: 'Formas de entrar',
    invitations: 'Com um link de convite: sempre.',
    passwordOn: 'Com a senha do servidor: ativada. Quem a conhece entra como {role}.',
    passwordOff: 'Com a senha do servidor: desativada.',
    requestOn: 'Pedindo só com um apelido: ativado. Entram como membros novos e esperam aprovação.',
    requestOff: 'Pedindo só com um apelido: desativado.',
    requestHint: 'Só o host ativa ou desativa os pedidos para entrar, na configuração do servidor.',
    roleNewMember: 'membros novos, que esperam a aprovação de um moderador',
    roleMember: 'membros, na hora',
    password: 'Senha do servidor',
    passwordSince: 'Definida ou alterada em {date}.',
    passwordNone: 'Nenhuma senha definida.',
    field: 'Nova senha',
    fieldHint:
      'De 8 a 128 caracteres. Quem a conhece pode entrar, então compartilhe só com quem você quer no servidor.',
    tooShort: 'A senha precisa de pelo menos 8 caracteres.',
    tooLong: 'A senha pode ter no máximo 128 caracteres.',
    role: 'Quem entra com a senha vira',
    newMember: 'Membro novo',
    newMemberHint: 'Espera no canal de boas-vindas até um moderador aprovar.',
    member: 'Membro',
    memberHint: 'Entra na hora, sem aprovação.',
    roleHint: 'Para mudar só o papel, digite a senha de novo, ou uma nova.',
    set: 'Definir senha',
    change: 'Trocar senha',
    saving: 'Salvando…',
    setFailed: 'A senha não foi definida. {reason}',
    badPassword: 'O servidor não aceitou essa senha. Ela precisa de 8 a 128 caracteres.',
    busy: 'O servidor está verificando outras senhas agora. Tente de novo em alguns segundos.',
    didSet: 'Senha definida. Quem a conhece agora pode entrar em {community} como {role}.',
    unaffected: 'Quem já entrou não é afetado.',
    remove: 'Remover senha',
    removeTitle: 'Remover a senha do servidor?',
    removeBody: 'Ninguém mais pode entrar com ela. Depois disso, dá para entrar {ways}.',
    waysInvite: 'com um link de convite',
    waysInviteOrRequest: 'com um link de convite, ou pedindo com um apelido e esperando aprovação',
    removing: 'Removendo…',
    removeFailed: 'A senha não foi removida. {reason}',
    didRemove: 'Senha removida. Agora só dá para entrar {ways}.',
  },
};
