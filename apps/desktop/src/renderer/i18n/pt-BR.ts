// Brazilian Portuguese messages. Typed `Dictionary`, so every English key must be here.

import type { Dictionary } from './types';

export const ptBR: Dictionary = {
  app: {
    name: 'PartyCast',
    skipToContent: 'Pular para o conteúdo principal',
    starting: 'Iniciando o PartyCast…',
    loadFailed:
      'O PartyCast não conseguiu ler os servidores salvos neste dispositivo. Reinicie o app; se continuar acontecendo, relate o problema com a versão do app.',
  },
  identity: {
    unprotected:
      'Nenhum chaveiro do sistema foi encontrado, então sua identidade está guardada sem criptografia neste dispositivo.',
    failed:
      'Não foi possível carregar a identidade deste dispositivo. Reinicie o PartyCast para tentar de novo.',
  },
  preferences: {
    open: 'Preferências',
    title: 'Preferências',
    language: 'Idioma',
    languageSystem: 'Igual ao sistema ({language})',
    theme: 'Tema',
    themeDark: 'Escuro',
    themeLight: 'Claro',
    close: 'Pronto',
  },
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
  shell: {
    servers: 'Servidores',
    addServer: 'Adicionar um servidor',
    channels: 'Canais de texto',
    noChannels: 'Este servidor ainda não tem canais.',
    unread: '{name}, não lido',
    mentions: { one: '{count} menção', other: '{count} menções' },
    noChannelPlaceholder: 'Escolha um canal para começar a conversar.',
    members: 'Membros',
    memberCount: { one: '{count} membro', many: '{count} de membros', other: '{count} membros' },
    online: 'Online — {count}',
    offline: 'Offline — {count}',
    you: '{name} (você)',
    memberSince: 'Membro desde {date}',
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
    edited: '(editada)',
    editedAt: 'Editada em {date}',
    silent: 'Enviada sem notificações',
    replyTo: 'Resposta a {name}',
    replyDeleted: 'A mensagem original foi apagada',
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
  },
  failure: {
    unreachable:
      'Não foi possível alcançar o servidor. Verifique sua conexão com a internet; se ela estiver funcionando, o servidor pode estar fora do ar, então fale com quem hospeda.',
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
    invalid_nickname: 'O servidor não aceitou esse apelido. Escolha outro.',
    forbidden: 'Seu cargo neste servidor não permite isso.',
    invalid_channel_name: 'Nomes de canal precisam de 1 a 32 caracteres visíveis.',
    invalid_message: 'Mensagens precisam ter de 1 a 4000 caracteres e não podem ficar em branco.',
    reaction_limit: 'Esta mensagem já tem o máximo de reações diferentes.',
    rate_limited: 'Muitas tentativas em pouco tempo. Espere um minuto e tente de novo.',
    busy: 'O servidor está ocupado com outras entradas. Tente de novo daqui a pouco.',
    not_found: 'O servidor não encontrou isso. Talvez tenha sido apagado.',
    internal:
      'O servidor teve um erro inesperado. Tente mais tarde; se continuar, peça a quem hospeda para verificar o log do servidor.',
    too_many_connections:
      'Esta conta já tem 8 conexões com o servidor. Feche o PartyCast em outro dispositivo ou janela e reconecte.',
    protocol:
      'O PartyCast e o servidor não se entenderam sobre o protocolo. Atualize o app; se não resolver, peça a quem hospeda para atualizar o servidor.',
  },
};
