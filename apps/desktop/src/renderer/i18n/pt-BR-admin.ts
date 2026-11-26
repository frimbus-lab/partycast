// Brazilian Portuguese messages for administering a server: channels and invitations.
// Part of `ptBR` (pt-BR.ts) under `admin`, kept apart only for the file size limit.

import type { Dictionary } from './types';

export const ptBRAdmin: Dictionary['admin'] = {
  cancel: 'Cancelar',
  dismiss: 'Fechar',
  channels: {
    create: 'Criar canal',
    createTitle: 'Criar um canal de texto',
    name: 'Nome do canal',
    nameHint: 'Até 32 caracteres. Todos no servidor veem o nome.',
    creating: 'Criando…',
    rename: 'Renomear canal',
    renameTitle: 'Renomear #{name}',
    save: 'Salvar',
    saving: 'Salvando…',
    moveUp: 'Mover para cima',
    moveDown: 'Mover para baixo',
    delete: 'Apagar canal',
    deleteTitle: 'Apagar #{name}?',
    deleteBody:
      'Todas as mensagens de #{name} serão apagadas para todos. Isso não pode ser desfeito.',
    deleting: 'Apagando…',
    failed: 'O canal não foi alterado. {reason}',
    moveFailed: 'Não foi possível mover #{name}. {reason}',
    problem: {
      empty: 'Digite um nome para o canal.',
      tooLong: 'Use no máximo 32 caracteres; este nome tem {length}.',
      invisible: 'Remova os caracteres invisíveis ou de controle do nome.',
      blank: 'Use pelo menos um caractere visível.',
    },
  },
  invite: {
    open: 'Convidar pessoas',
    title: 'Convidar pessoas para {name}',
    lede: 'Qualquer pessoa com o link pode entrar enquanto ele valer, então envie só para quem você confia.',
    role: 'Entra como',
    uses: 'Número de usos',
    unlimited: 'Sem limite',
    useCount: { one: '{count} uso', other: '{count} usos' },
    expiry: 'Expira depois de',
    never: 'Nunca',
    expiryChoice: {
      hour: '1 hora',
      halfDay: '12 horas',
      day: '1 dia',
      week: '7 dias',
      month: '30 dias',
    },
    create: 'Criar link',
    creating: 'Criando link…',
    link: 'Link de convite',
    linkHint: 'Copie agora: o servidor não guarda uma cópia, então ele aparece só uma vez.',
    copy: 'Copiar',
    copied: 'Copiado',
    copyFailed: 'Não foi possível copiar o link. Selecione-o e copie você mesmo.',
    another: 'Criar outro link',
    done: 'Pronto',
    failed: 'O convite não foi criado. {reason}',
    unverified:
      'Um convite foi criado, mas o link que o servidor deu para ele não pôde ser verificado, então ele não aparece. Admins podem revogá-lo.',
  },
};
