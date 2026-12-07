// Brazilian Portuguese messages. Typed `Dictionary`, so every English key must be here.

import { accessPtBR } from './access-pt-BR';
import { attachmentsPtBR } from './attachments-pt-BR';
import { connectionPtBR } from './connection-pt-BR';
import { devicesPtBR } from './devices-pt-BR';
import { findPtBR } from './find-pt-BR';
import { phrasePtBR } from './phrase-pt-BR';
import { ptBRAdmin } from './pt-BR-admin';
import { ptBRSettings } from './pt-BR-settings';
import { recoveryPtBR } from './recovery-pt-BR';
import type { Dictionary } from './types';
import { updatesPtBR } from './updates-pt-BR';
import { voicePtBR } from './voice-pt-BR';
import { watchLinkPtBR } from './watch-link-pt-BR';

export const ptBR: Dictionary = {
  app: {
    name: 'PartyCast',
    skipToContent: 'Pular para o conteúdo principal',
    close: 'Fechar',
    starting: 'Iniciando o PartyCast…',
    loadFailed:
      'O PartyCast não conseguiu ler os servidores salvos neste dispositivo. Reinicie o app; se continuar acontecendo, relate o problema com a versão do app.',
  },
  identity: {
    unprotected:
      'Nenhum chaveiro do sistema foi encontrado, então sua identidade está guardada sem criptografia neste dispositivo.',
    failed:
      'Não foi possível carregar a identidade deste dispositivo. Reinicie o PartyCast para tentar de novo.',
    dismiss: 'Dispensar',
  },
  ...ptBRSettings,
  ...recoveryPtBR,
  ...accessPtBR,
  ...phrasePtBR,
  ...devicesPtBR,
  languages: {
    en: 'English',
    'pt-BR': 'Português (Brasil)',
  },
  add: {
    firstRunEyebrow: 'Boas-vindas ao PartyCast',
    firstRunTitle: 'Recebeu um convite?',
    firstRunLede:
      'Cada servidor PartyCast pertence ao amigo que o hospeda. Cole o link de convite que ele enviou e só falta escolher um apelido para entrar na turma.',
    title: 'Adicionar um servidor',
    lede: 'Cole um link de convite de quem hospeda o servidor.',
    linkLabel: 'Link de convite',
    linkHint: 'Ele se parece com https://servidor.exemplo/i/codigo#pc1-…',
    submit: 'Continuar',
    back: 'Voltar',
    empty: 'Cole um link de convite primeiro.',
  },
  join: {
    checking: 'Verificando o convite…',
    failedTitle: 'Este convite não funcionou',
    eyebrow: 'Você foi convidado para',
    server: 'Servidor',
    fingerprint: 'Impressão digital',
    nicknameLabel: 'Seu apelido',
    nicknameHint: 'É assim que a turma vê você. Até 32 caracteres.',
    nicknameDefaultHint:
      'Deixe vazio para usar seu apelido padrão, {nickname}, que acompanha suas mudanças. Até 32 caracteres.',
    nicknameNeeded: 'Digite um apelido. Você não tem um apelido padrão para usar no lugar.',
    makeDefault: 'Usar também como meu apelido padrão',
    pictureLabel: 'Sua foto',
    pictureDefaultHint: 'Deixe assim para usar sua foto padrão, que acompanha suas mudanças.',
    pictureHint: 'Opcional. Sem foto, a turma vê suas iniciais.',
    nicknamePausedHint:
      'Seu apelido padrão está pausado até você mantê-lo em Meu perfil, então digite um. Até 32 caracteres.',
    picturePausedHint:
      'Sua foto padrão está pausada até você mantê-la em Meu perfil; este servidor a recebe então. Até lá, a turma vê suas iniciais.',
    choosePicture: 'Escolher uma foto…',
    useDefaultPicture: 'Usar minha foto padrão',
    submit: 'Entrar no servidor',
    joining: 'Entrando…',
    noAccount:
      'Sem conta nem senha. O PartyCast guarda uma chave para este servidor neste dispositivo.',
    notNow: 'Agora não',
    tryAnother: 'Usar outro link',
    retry: 'Tentar de novo',
    cancelled: 'Entrada cancelada. Entre quando quiser.',
    opening: 'Abrindo {community}…',
  },
  nickname: {
    empty: 'Digite um apelido.',
    tooLong: 'Use no máximo 32 caracteres; este apelido tem {length}.',
    invisible: 'Remova os caracteres invisíveis ou de controle do apelido.',
    blank: 'Use pelo menos um caractere visível.',
  },
  conflict: {
    eyebrow: 'Identidade alterada',
    keep: 'Continuar usando {name}',
    presentedName: 'Nome que apresenta agora (não verificado)',
    title: 'A identidade deste servidor mudou',
    body: 'Este endereço agora apresenta uma impressão digital diferente daquela com que este dispositivo entrou. Isso acontece quando quem hospeda reinstala o servidor, mas também pode significar que outra pessoa controla o endereço.',
    advice:
      'Pergunte a quem hospeda se o servidor foi reinstalado. Se foi, esqueça o servidor aqui e entre de novo com este convite.',
    pinned: 'Entrou com',
    presented: 'Agora apresenta',
    forget: 'Esquecer servidor',
    forgetCancelled: 'O servidor não foi esquecido.',
  },
  status: {
    connecting: 'Conectando…',
    connected: 'Conectado',
    reconnecting: 'Conexão perdida. Reconectando…',
    failed: 'Desconectado',
    retry: 'Reconectar',
  },
  connection: connectionPtBR,
  attachments: attachmentsPtBR,
  voice: voicePtBR,
  watchLink: watchLinkPtBR,
  updates: updatesPtBR,
  shell: {
    servers: 'Servidores',
    addServer: 'Adicionar um servidor',
    channels: 'Canais de texto',
    noChannels: 'Este servidor ainda não tem canais.',
    unread: '{name}, não lido',
    mentions: { one: '{count} menção', other: '{count} menções' },
    noChannelPlaceholder: 'Escolha um canal para começar a conversar.',
    members: 'Membros',
    membersHeading: 'Membros — {count}',
    groups: {
      owner: 'Dono — {count}',
      admin: 'Admins — {count}',
      moderator: 'Moderadores — {count}',
      member: 'Membros — {count}',
      newMember: 'Membros novos — {count}',
    },
    offline: 'Offline — {count}',
    you: '{name} (você)',
    memberSince: 'Membro desde {date}',
    showMembers: 'Mostrar a lista de membros',
    hideMembers: 'Ocultar a lista de membros',
    memberOptions: 'Opções de {name}',
    leave: 'Sair do servidor',
    leaveFailed: 'Você não saiu do servidor. {reason}',
    forget: 'Esquecer este servidor',
    forgetFailed: 'O servidor não foi esquecido. {reason}',
    newMember: 'Você entrou como membro novo: vê só este canal até um moderador aprovar você.',
    newMemberWaiting: 'Você entrou como membro novo. Um moderador vai aprovar você em breve.',
    waitingTitle: 'Esperando aprovação',
    waitingForApproval:
      'Boas-vindas! Um moderador vai aprovar você em breve, e aí você verá todos os canais.',
    waiting: {
      one: '{count} membro novo está esperando aprovação.',
      other: '{count} membros novos estão esperando aprovação.',
    },
    review: 'Revisar',
  },
  chat: {
    messages: 'Mensagens em #{name}',
    loading: 'Carregando mensagens…',
    loadingOlder: 'Carregando mensagens anteriores…',
    loadFailed: 'Não foi possível carregar as mensagens. {reason}',
    retry: 'Tentar de novo',
    crashed: 'Não foi possível mostrar #{name}: algo que o servidor enviou não é válido.',
    beginning: 'Este é o começo de #{name}.',
    emptyTitle: 'Boas-vindas a #{name}',
    emptyBody: 'Nenhuma mensagem ainda. Mande um oi para começar.',
    unknownMember: 'ex-membro',
    deleted: 'Mensagem apagada',
    edited: '(editada)',
    editedAt: 'Editada em {date}',
    silent: 'Enviada sem notificações',
    replyTo: 'Resposta a {name}',
    replyDeleted: 'Mensagem original apagada',
    replyLoading: 'Carregando a mensagem original…',
    replyUnavailable: 'Não foi possível carregar a mensagem original',
    jumpToReply: 'Ir para a mensagem respondida, de {name}',
    reaction: { one: '{emoji}: {count} reação', other: '{emoji}: {count} reações' },
    reactionMine: {
      one: '{emoji}: você reagiu',
      other: '{emoji}: {count} reações, incluindo a sua',
    },
    spoiler: 'Spoiler, oculto. Ative para revelar.',
    newDivider: 'Novas',
    newMessages: {
      one: '{count} mensagem nova desde {time}',
      other: '{count} mensagens novas desde {time}',
    },
    manyNewMessages: 'Mais de {count} mensagens novas desde {time}',
    jumpToUnread: 'Ir até elas',
    jumpToPresent: 'Ir para o presente',
    newBelow: { one: '{count} mensagem nova', other: '{count} mensagens novas' },
    typing: { one: '{names} está digitando…', other: '{names} estão digitando…' },
    typingSeveral: 'Várias pessoas estão digitando…',
    arrivalsRegion: 'Mensagens novas',
    typingRegion: 'Quem está digitando',
    announceMessage: '{name}: {text}',
    announceMention: '{name} mencionou você: {text}',
    announceMany: {
      one: '{count} mensagem nova de {names}',
      other: '{count} mensagens novas de {names}',
    },
    announceManyPeople: { one: '{count} mensagem nova', other: '{count} mensagens novas' },
    announceMentioned: { one: '{names} mencionou você.', other: '{names} mencionaram você.' },
    announceSpoiler: 'spoiler',
    mentionsYou: 'Menciona você.',
    composer: 'Mensagem em #{name}',
    send: 'Enviar',
    charactersLeft: { one: 'Resta {count} caractere', other: 'Restam {count} caracteres' },
    charactersOver: {
      one: '{count} caractere acima do limite',
      other: '{count} caracteres acima do limite',
    },
    blank: 'Escreva uma mensagem primeiro.',
    controlCharacters: 'Remova os caracteres de controle invisíveis antes de enviar.',
    sending: 'Enviando…',
    notSent: 'Não enviada. {reason}',
    retrySend: 'Tentar de novo',
    discard: 'Descartar',
    actions: 'Ações da mensagem',
    menu: 'Opções da mensagem',
    more: 'Mais ações',
    reply: 'Responder',
    edit: 'Editar',
    delete: 'Apagar',
    cancel: 'Cancelar',
    save: 'Salvar',
    dismiss: 'Fechar',
    editLabel: 'Editar mensagem',
    editHint: 'Enter para salvar, Esc para cancelar.',
    editFailed: 'Sua edição não foi salva. {reason}',
    deleteTitle: 'Apagar esta mensagem?',
    deleteOthersTitle: 'Apagar a mensagem de {name}?',
    deleteBody: 'Isso não pode ser desfeito.',
    deleteOthersBody:
      'Isso não pode ser desfeito. O registro de auditoria do servidor guarda que você a apagou.',
    deleteTip: 'Dica: segure Shift ao escolher Apagar para pular esta pergunta.',
    deleteFailed: 'A mensagem não foi apagada. {reason}',
    replyingTo: 'Respondendo a',
    ping: 'Mencionar',
    pingHint: 'Mencionar {name} nesta resposta',
    cancelReply: 'Cancelar resposta',
    replyTargetDeleted: 'A mensagem que você respondia foi apagada. A sua será enviada sem ela.',
    react: 'Adicionar reação',
    quickReact: 'Reagir com {emoji}',
    quickUnreact: 'Remover sua reação {emoji}',
    reactFailed: 'A reação não foi alterada. {reason}',
    pickerTitle: 'Adicionar uma reação',
    pickerEmoji: 'Emojis',
    pickerOther: 'Ou digite qualquer emoji',
    pickerAdd: 'Adicionar',
    pickerInvalid: 'Digite ou cole um único emoji.',
    pickerFull: 'Esta mensagem já tem 20 reações diferentes; reaja com uma delas.',
    suggestionsLabel: 'Membros para mencionar',
    suggestions: {
      one: '{count} membro encontrado. Setas para escolher, Enter para mencionar.',
      other: '{count} membros encontrados. Setas para escolher, Enter para mencionar.',
    },
  },
  notifications: {
    title: 'Notificações',
    level: { all: 'Todas as mensagens', mentions: 'Só @menções', nothing: 'Nada' },
    inherit: 'Padrão do servidor ({level})',
    mute: 'Silenciar',
    muteFor: {
      quarter: 'Por 15 minutos',
      hour: 'Por 1 hora',
      evening: 'Por 8 horas',
      day: 'Por 24 horas',
    },
    muteForever: 'Até eu reativar',
    mutedUntil: 'Silenciado até {time}',
    mutedForever: 'Silenciado até você reativar',
    unmute: 'Reativar',
    channelMenu: 'Opções de #{name}',
    serverMenu: 'Opções do servidor',
    markRead: 'Marcar como lido',
    muted: 'silenciado',
  },
  ...findPtBR,
  shortcuts: {
    title: 'Atalhos de teclado',
    close: 'Pronto',
    everywhere: 'Em qualquer lugar',
    inChannel: 'Num canal',
    onMessage: 'Numa mensagem em foco',
    switcher: 'Ir para um canal ou servidor',
    nextUnread: 'Próximo canal não lido',
    previousUnread: 'Canal não lido anterior',
    settings: 'Abrir as configurações de usuário',
    sheet: 'Mostrar estes atalhos',
    members: 'Mostrar ou ocultar a lista de membros',
    markRead: 'Marcar o canal como lido e ir para o presente',
    editLast: 'Editar sua última mensagem, com o campo vazio',
    mention: 'Mencionar alguém',
    newLine: 'Nova linha',
    move: 'Passar de uma mensagem a outra',
    edit: 'Editar sua mensagem',
    reply: 'Responder',
    react: 'Adicionar uma reação',
    delete: 'Apagar (com Shift, sem perguntar)',
    menu: 'Abrir o menu da mensagem',
  },
  presence: {
    online: 'Online',
    idle: 'Ausente',
    offline: 'Offline',
  },
  roles: {
    owner: 'Dono',
    admin: 'Admin',
    moderator: 'Moderador',
    member: 'Membro',
    newMember: 'Membro novo',
  },
  admin: ptBRAdmin,
  failure: {
    unreachable:
      'Não foi possível alcançar o servidor. Verifique sua conexão com a internet; se ela estiver funcionando, o servidor pode estar fora do ar, então fale com quem hospeda.',
    server_down:
      'O servidor está fora do ar no momento; o proxy de quem hospeda respondeu no lugar dele. Tente mais tarde ou fale com quem hospeda.',
    not_partycast:
      'Esse endereço respondeu, mas não como um servidor PartyCast. Confira o link com quem hospeda.',
    fingerprint_mismatch:
      'A identidade do servidor não confere com o convite, então o PartyCast não entrou. Peça um novo link a quem hospeda antes de tentar de novo.',
    proof_invalid:
      'O servidor não conseguiu provar a própria identidade, então o PartyCast parou antes de entrar. Peça a quem hospeda para verificar o servidor.',
    unexpected:
      'O servidor respondeu de um jeito que o PartyCast não entende. Tente de novo; se continuar, peça a quem hospeda para atualizar o servidor.',
    invalid_link:
      'Esse não é um link de convite do PartyCast. Os links se parecem com https://servidor.exemplo/i/codigo#pc1-…; peça um novo a quem hospeda.',
    not_joined: 'Este dispositivo não entrou nesse servidor. Entre com um link de convite.',
    invalid_request: 'O PartyCast recusou um pedido inválido. Reinicie o app e tente de novo.',
    pin_conflict:
      'Este dispositivo conhece outra identidade para este servidor. Esqueça o servidor e entre de novo.',
    cancelled: 'Cancelado. Nada foi alterado.',
    invalid_address:
      'Isso não é um endereço de servidor. Digite como o administrador escreveu, por exemplo amigos.example.com, sem caminho.',
    invalid_fingerprint:
      'Isso não é uma impressão digital. Impressões digitais começam com pc1-; copie de novo do administrador, ou deixe em branco.',
    incompatibleApp:
      'Este servidor precisa de uma versão mais nova do PartyCast. Atualize o app e tente de novo.',
    incompatibleServer:
      'Este servidor usa uma versão do PartyCast antiga demais para este app. Peça a quem hospeda para atualizar o servidor.',
    bad_request:
      'O servidor recusou o pedido por estar malformado. Atualize o PartyCast; se não resolver, fale com quem hospeda.',
    authentication_failed:
      'O servidor não aceitou a entrada deste dispositivo. Tente de novo; se continuar falhando, peça a quem hospeda para verificar o servidor.',
    unauthorized: 'Sua sessão neste servidor terminou. Reconecte para entrar de novo.',
    not_a_member:
      'Este dispositivo não é membro deste servidor. Peça um novo convite a quem hospeda.',
    invitation_invalid:
      'Este convite expirou, foi revogado ou já foi usado. Peça um novo a quem hospeda.',
    password_incorrect: 'Essa senha não está certa.',
    invalid_nickname: 'O servidor não aceitou esse apelido. Escolha outro.',
    kicked:
      'Um moderador removeu você deste servidor. Para voltar, você precisa de um novo convite.',
    left: 'Você saiu deste servidor.',
    nickname_taken: 'Alguém neste servidor já usa esse apelido. Escolha outro.',
    banned: 'Você foi banido deste servidor.',
    last_owner:
      'Você é o último dono, então não pode sair. Quem hospeda pode tornar outro membro dono pelo terminal do host antes.',
    device_revoked:
      'Este dispositivo foi desconectado deste servidor. Vincule-o de novo para usá-lo aqui.',
    last_device:
      'Este é o seu único dispositivo neste servidor, então não pode ser desconectado. Saia do servidor em vez disso.',
    key_in_use:
      'Este computador já entrou neste servidor separadamente. Saia dessa participação para vinculá-lo, ou mantenha as duas.',
    inbox_full:
      'Seu outro dispositivo tem atualizações demais esperando neste servidor. Abra o PartyCast nele e tente de novo.',
    approval_not_allowed:
      'Este dispositivo não pode aprovar essa frase. Só uma primeira frase pode ser aprovada, por outro dispositivo, e os dois precisam estar vinculados há pelo menos sete dias.',
    forbidden: 'Seu cargo neste servidor não permite isso.',
    feature_disabled: 'Este servidor não oferece isso. Peça a quem hospeda para ativar.',
    invalid_channel_name: 'Nomes de canal precisam de 1 a 32 caracteres visíveis.',
    invalid_message: 'Mensagens precisam ter de 1 a 4000 caracteres e não podem ficar em branco.',
    reaction_limit: 'Esta mensagem já tem o máximo de reações diferentes.',
    invalid_image:
      'O servidor não conseguiu usar essa imagem. Use uma imagem PNG, JPEG ou WebP de até 5 MB e 2048 × 2048 pixels.',
    too_many_uploads:
      'Você enviou várias fotos que não está usando. Use uma delas, ou espere, antes de enviar outra.',
    rate_limited: 'Muitas tentativas em pouco tempo. Espere um minuto e tente de novo.',
    busy: 'O servidor está ocupado. Tente de novo daqui a pouco.',
    file_too_large: 'Esse arquivo é maior do que este servidor aceita.',
    storage_full:
      'Este servidor não tem mais espaço para arquivos. Peça ao host para liberar espaço.',
    invalid_attachment: 'Um arquivo desta mensagem não pôde ir com ela. Remova-o e anexe de novo.',
    watch_full: 'Já há tantas pessoas assistindo quanto este servidor permite.',
    not_sharing: 'Compartilhe sua tela em um canal de voz primeiro.',
    not_found: 'O servidor não encontrou isso. Talvez tenha sido apagado.',
    internal:
      'O servidor teve um erro inesperado. Tente mais tarde; se continuar, peça a quem hospeda para verificar o log do servidor.',
    too_many_connections:
      'Esta conta já tem 8 conexões com o servidor. Feche o PartyCast em outro dispositivo ou janela e reconecte.',
    protocol:
      'O PartyCast e o servidor não se entenderam sobre o protocolo. Atualize o app; se não resolver, peça a quem hospeda para atualizar o servidor.',
  },
};
