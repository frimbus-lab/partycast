// Mensagens em português da frase de recuperação na janela principal (ADR 0033):
// Configurações de usuário → Avançado → Identidade → Frase de recuperação, o aviso que a
// sugere e recuperar com a frase na primeira execução. As da janela segura ficam em
// phrase-pt-BR.ts.

import type { Dictionary } from './types';

export const myPhrasePtBR: Pick<Dictionary, 'myPhrase'> = {
  myPhrase: {
    heading: 'Frase de recuperação',
    what: 'Doze palavras no papel trazem você de volta a todos os servidores se você perder todos os seus dispositivos.',
    none: 'Você ainda não tem uma frase de recuperação.',
    kept: 'Você tem uma frase de recuperação, e este dispositivo pode conferi-la.',
    notKept:
      'Você tem uma frase de recuperação. Este dispositivo ainda não pode conferi-la: ela foi criada em outro dispositivo cuja mensagem ainda não chegou.',
    needServer: 'Entre num servidor primeiro: seus servidores guardam a frase para você.',
    serversLabel: 'A frase nos seus servidores',
    state: {
      none: 'Sem frase',
      inEffect: 'Em vigor',
      queued: 'Esperando chegar ao servidor',
      unsupported: 'Precisa de uma atualização do servidor',
      unknown: 'Não foi possível alcançar',
    },
    waiting: {
      set: 'A nova frase entra em vigor em {date}',
      replace: 'A substituição entra em vigor em {date}',
      remove: 'A remoção entra em vigor em {date}',
      unknown: 'Uma mudança entra em vigor em {date}',
    },
    fromThisDevice: 'pedida deste dispositivo',
    approvable: 'você pode aprová-la deste dispositivo',
    pendingReplaced: '{device} substituiu sua frase de recuperação em {date}.',
    pendingRemoved: '{device} removeu sua frase de recuperação em {date}.',
    pendingTrust:
      'Este dispositivo aceita a mudança em {date}, a menos que você a recuse aqui ou desconecte aquele dispositivo.',
    anotherDevice: 'Outro dispositivo seu',
    confirmChange: 'Confirmar',
    declineChange: 'Recusar',
    create: 'Criar uma frase de recuperação',
    replace: 'Substituir',
    check: 'Conferir minha frase',
    recover: 'Recuperar com minha frase',
    remove: 'Remover',
    approve: 'Aprovar deste dispositivo',
    cancelPending: 'Cancelar a mudança pendente',
    done: {
      create: 'Sua frase de recuperação foi criada. O estado em cada servidor está abaixo.',
      replace: 'Sua nova frase de recuperação foi criada. O estado em cada servidor está abaixo.',
      recover: 'Suas participações foram recuperadas neste dispositivo.',
      check: 'A conferência terminou.',
      remove: 'Remoção pedida. Cada servidor remove a frase depois de sete dias.',
      confirmChange: 'A mudança foi confirmada neste dispositivo.',
      declineChange: 'A mudança foi recusada. Este dispositivo mantém a frase em que confiava.',
      approve: 'A nova frase foi aprovada.',
      cancelPending: 'A mudança pendente foi cancelada.',
    },
    cancelled: 'Nada foi alterado.',
    busy: 'A janela da frase de recuperação já está aberta.',
    nothing: 'Não havia nada a fazer.',
    failed: 'Isso não funcionou. Tente de novo.',
    open: 'A janela da frase de recuperação está aberta.',
    committed: 'Guardada nos seus servidores:',
    recovered: 'Recuperada nos seus servidores:',
    commit: {
      set: 'em vigor',
      waits: 'espera sete dias ou a aprovação de um segundo dispositivo',
      queued: 'tentado de novo depois',
      unsupported: 'precisa de uma atualização do servidor',
      failed: 'falhou',
    },
    recoverOutcome: {
      recovered: 'recuperado',
      notMember: 'nenhum membro de lá tem esta frase',
      keyInUse: 'este dispositivo já tem outra participação lá',
      banned: 'banido',
      unreachable: 'não foi possível alcançar',
      tooOld: 'precisa de uma atualização do servidor',
      pinConflict: 'este dispositivo o conhece com outra impressão digital',
      failed: 'falhou',
    },
    nudge: {
      secondServer:
        'Agora você está em mais de um servidor. Uma frase de recuperação traz você de volta a todos eles se você perder seus dispositivos.',
      linkedDevice:
        'Você vinculou um dispositivo. Uma frase de recuperação traz você de volta se você perder todos os seus dispositivos.',
      moderator:
        'Agora você ajuda a cuidar de um servidor. Uma frase de recuperação traz você de volta se você perder todos os seus dispositivos.',
      week: 'Uma frase de recuperação traz você de volta a todos os servidores se você perder todos os seus dispositivos.',
      owner:
        'Você é dono de um servidor. Sem uma frase de recuperação, perder todos os dispositivos significa que o host terá de restaurar você pela linha de comando.',
    },
    notNow: 'Agora não',
  },
};
