// Mensagens em português dos seus próprios dispositivos (ADR 0029 a 0032): Configurações de
// usuário → Dispositivos, vincular um dispositivo de lá e vincular este a um dispositivo
// existente na primeira execução. As da frase de recuperação ficam em my-phrase-pt-BR.ts.

import { myPhrasePtBR } from './my-phrase-pt-BR';
import type { Dictionary } from './types';

type Devices = Pick<Dictionary, 'myDevices' | 'linking' | 'linkGuest' | 'myPhrase'>;

export const devicesPtBR: Devices = {
  myDevices: {
    lede: 'Cada dispositivo em que você usa o PartyCast tem a própria chave nos seus servidores. Vincule um dispositivo novo aqui, renomeie um ou desconecte um se você o perder.',
    loading: 'Carregando seus dispositivos…',
    failed: 'Não foi possível carregar seus dispositivos.',
    retry: 'Tentar de novo',
    thisDevice: 'Este dispositivo',
    thisDeviceTag: 'este dispositivo',
    unnamed: 'Dispositivo sem nome',
    linkedOn: 'Vinculado em {date}',
    linkedBy: 'Vinculado em {date} por {device}',
    addedOn: 'Adicionado em {date}',
    activeToday: 'Ativo hoje',
    activeYesterday: 'Ativo ontem',
    activeDaysAgo: { one: 'Ativo há {count} dia', other: 'Ativo há {count} dias' },
    onlyOn: 'Listado só por {server}: nenhum dos seus dispositivos vinculados o conhece.',
    standing: {
      enrolled: 'Conectado',
      revoked: 'Desconectado',
      pending: 'Desconectado quando o servidor voltar',
      notTold: 'Ainda não avisado',
      unreachable: 'Não foi possível alcançar',
      unsupported: 'Precisa de uma atualização do servidor',
    },
    serversLabel: 'Servidores de {device}',
    share: 'Convidar para {server}',
    shared:
      'Convites enviados. Seus outros dispositivos entram em {server} na próxima vez que estiverem on-line.',
    shareDeclined: 'Nenhum convite foi enviado.',
    shareNothing: 'Nenhum dos seus dispositivos precisa de convite para {server}.',
    lastDevice:
      'Este é o seu único dispositivo em {servers}, então não pode ser desconectado lá. Saia do servidor em vez disso.',
    rename: 'Renomear',
    renameLabel: 'Renomear {device}',
    nameLabel: 'Nome do dispositivo',
    nameHint: 'Seus servidores guardam o nome, então os moderadores deles podem vê-lo.',
    save: 'Salvar',
    cancel: 'Cancelar',
    problem: {
      empty: 'Digite um nome.',
      tooLong: 'Use no máximo 32 caracteres; este nome tem {length}.',
      invisible: 'Remova os caracteres invisíveis ou de controle do nome.',
      blank: 'Use pelo menos um caractere visível.',
    },
    signOut: 'Desconectar',
    signOutLabel: 'Desconectar {device}',
    signOutThis: 'Desconectar este dispositivo',
    working: 'Perguntando…',
    declined: 'Nada foi alterado.',
    invalid: 'Esse dispositivo não está mais na lista.',
    actionFailed: 'Isso não funcionou. Tente de novo.',
    renamedAll: '{device} foi renomeado em todos os servidores.',
    signedOutAll: '{device} foi desconectado de todos os servidores.',
    signedOutThis: 'Este dispositivo foi desconectado dos seus servidores.',
    partly: 'Feito em {done} de {total} servidores.',
    outcomePending:
      '{servers}: ainda não alcançados. {device} ainda pode usá-los até eles voltarem.',
    outcomeLast:
      '{servers}: {device} é o seu único dispositivo lá, então continua. Saia em vez disso.',
    outcomeFailed: '{servers}: {reason}',
    children: '{device} tinha vinculado {devices}. Desconectar esses também?',
    noticesHeading: 'Pendente neste dispositivo',
    anotherDevice: 'Outro dispositivo seu',
    invitation: '{device} entrou em {server}, mas este dispositivo ainda não entrou.',
    invitationStatus: {
      unreachable: 'Não foi possível alcançar {server}. O PartyCast tenta de novo sozinho.',
      keyInUse:
        'Este dispositivo já tem outra participação em {server}. Saia dessa participação e tente de novo.',
      pinConflict:
        'Este dispositivo conhece {server} com outra impressão digital, então não entrou. Se o host reinstalou o servidor, esqueça-o primeiro.',
      unsupported: '{server} roda um PartyCast mais antigo. Peça ao host para atualizá-lo.',
      expired:
        'O convite expirou. No outro dispositivo, convide este para {server} de novo em Configurações de usuário → Dispositivos.',
      failed: '{server} recusou o convite.',
    },
    left: '{device} saiu de {server}. Este dispositivo continua participando de lá.',
    undelivered: {
      one: '{count} atualização para {device} está esperando: nenhum dos servidores que vocês compartilham a aceitou ainda.',
      other:
        '{count} atualizações para {device} estão esperando: nenhum dos servidores que vocês compartilham as aceitou ainda.',
    },
    joined: 'Você entrou em {server}.',
    dismiss: 'Dispensar',
  },
  linking: {
    heading: 'Vincular um dispositivo',
    hint: 'Para usar seus servidores em outro computador, abra o PartyCast lá e escolha “Vincular a um dispositivo existente”.',
    start: 'Vincular um dispositivo',
    starting: 'Abrindo um vínculo…',
    noRelay:
      'Nenhum dos seus servidores pode vincular dispositivos agora. Vincular precisa de um servidor alcançável com o PartyCast 0.3 ou mais recente.',
    busy: 'Outro vínculo já está em andamento. Cancele-o primeiro.',
    failed: 'Não foi possível abrir o vínculo. Tente de novo.',
    via: 'Por {server}',
    instructions:
      'No dispositivo novo, escolha “Vincular a um dispositivo existente” e digite este código ou abra o link do QR code.',
    code: 'Código',
    qr: 'QR code do link de vínculo',
    expires: 'O código funciona até {time}.',
    cancel: 'Cancelar',
    again: 'Vincular outro dispositivo',
    newDevice: 'o dispositivo novo',
    otherDevice: 'seu outro dispositivo',
    waitingHost: 'Esperando o dispositivo novo…',
    waitingGuest: 'Conectando ao seu outro dispositivo…',
    comparing:
      'Os dois dispositivos mostram seis dígitos agora. Confira se são iguais e confirme em cada um.',
    transferringHost: 'Compartilhando seus servidores com {device}…',
    transferringGuest: 'Recebendo seus servidores de {device}…',
    enrollingHost: 'Conectando {device} aos seus servidores…',
    enrollingGuest: 'Conectando aos seus servidores…',
    doneHost: '{device} está vinculado.',
    doneGuest: 'Este dispositivo está vinculado a {device}.',
    end: {
      expired: 'O código expirou depois de 10 minutos. Comece de novo para ter outro.',
      peerLeft: 'O outro dispositivo saiu ou fechou o PartyCast.',
      tooLarge: 'Foi enviado dados demais pelo servidor, então ele interrompeu o vínculo.',
      refused: 'O servidor recusou o vínculo: o código já foi usado ou terminou. Comece de novo.',
      declined:
        'Disseram que os dígitos eram diferentes ou recusaram o compartilhamento. Nada foi compartilhado.',
      timedOut: 'Ninguém confirmou os dígitos a tempo. Nada foi compartilhado.',
      undecryptable:
        'Uma mensagem foi alterada no caminho, então o vínculo parou. Nada foi compartilhado.',
      tampered:
        'Alguém pode ter tentado interceptar o vínculo, então ele parou. Nada foi compartilhado.',
      malformed:
        'O outro dispositivo roda um PartyCast com o qual este não consegue vincular. Atualize os dois.',
      unreachable: 'O servidor parou de responder.',
      cancelled: 'O vínculo foi cancelado.',
      failed: 'Algo deu errado neste dispositivo. Os logs do app dizem o quê.',
    },
    serversLabel: 'Seus servidores',
    server: {
      pending: 'Esperando',
      joined: 'Entrou',
      keyInUse: 'Este dispositivo já tem outra participação lá',
      unsupported: 'Precisa de uma atualização do servidor',
      unreachable: 'Não foi possível alcançar; ele vem depois',
      notInvited: 'Ainda sem convite; ele vem depois',
      failed: 'Falhou: {reason}',
    },
  },
  linkGuest: {
    offerHint: 'Já usa o PartyCast em outro dispositivo?',
    offer: 'Vincular a um dispositivo existente',
    recoverHint: 'Perdeu todos os seus dispositivos?',
    recover: 'Recuperar com minha frase de recuperação',
    eyebrow: 'Vincular a um dispositivo existente',
    title: 'Use seus servidores aqui',
    lede: 'Num dispositivo que tem o PartyCast, abra Configurações de usuário → Dispositivos e escolha “Vincular um dispositivo”. Depois digite aqui o código que ele mostra ou abra o link dele.',
    codeLabel: 'Código ou link',
    codeHint: 'O código se parece com ABCD-EFGH@example.com.',
    empty: 'Digite o código ou cole o link.',
    labelLabel: 'Dê um nome a este dispositivo',
    labelHint:
      'Opcional. Identifica este dispositivo na sua lista de dispositivos, por exemplo “Notebook”.',
    submit: 'Conectar',
    connecting: 'Conectando…',
    back: 'Voltar',
    invalidCode: 'Isso não é um código ou link de vínculo. Confira no outro dispositivo.',
    invalidLabel: 'Esse nome não pode ser usado. Escolha outro.',
    unreachable:
      'Não foi possível alcançar o servidor do código. Verifique sua conexão ou o código.',
    unsupported: 'Esse servidor não consegue vincular dispositivos. Peça ao host para atualizá-lo.',
    relayMismatch:
      'O servidor nesse endereço não corresponde ao link, então o PartyCast não se conectou. O link pode ter sido alterado: comece de novo no outro dispositivo.',
    cancelled: 'Você não se conectou. Nada foi enviado.',
    busy: 'Outro vínculo já está em andamento.',
    failed: 'O PartyCast não conseguiu se conectar. Tente de novo.',
    open: 'Abrir o PartyCast',
    retry: 'Tentar de novo',
    startAgain: 'Começar de novo',
    keyInUse:
      'Este dispositivo já tem outra participação em {server}. Saia dessa participação neste dispositivo e tente de novo.',
  },
  ...myPhrasePtBR,
};
