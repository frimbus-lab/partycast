// Mensagens em português do Brasil para os links de recuperação (ADR 0034).

import type { Dictionary } from './types';

export const recoveryPtBR: Pick<Dictionary, 'recover' | 'recoveryLinks'> = {
  recover: {
    checking: 'Verificando o link de recuperação…',
    eyebrow: 'Recupere sua participação em',
    what: 'Este dispositivo passa a ser um dos seus dispositivos nesta comunidade, com seu apelido, seu papel e seu histórico.',
    signOut:
      'Quem administra e criou este link escolheu se seus outros dispositivos são desconectados. Se escolheu, eles são desconectados assim que você recuperar.',
    trust:
      'Continue só se alguém da administração de {community} enviou este link porque você perdeu seus dispositivos.',
    labelLabel: 'Dê um nome a este dispositivo',
    labelHint:
      'Opcional. Ele identifica este dispositivo na sua lista de dispositivos, por exemplo “Notebook”.',
    submit: 'Recuperar participação',
    recovering: 'Recuperando…',
    cancelled: 'Você não recuperou. Nada foi enviado.',
    doneTitle: 'Que bom ter você de volta, {nickname}',
    doneBody:
      'Este dispositivo agora é um dos dispositivos de {nickname} em {community}, com seu papel e seu histórico.',
    alreadyTitle: 'Este dispositivo já é seu',
    alreadyBody:
      'Este dispositivo já era um dos dispositivos de {nickname} em {community}, então só entrou. O link de recuperação não foi usado.',
    open: 'Abrir {community}',
    failedTitle: 'Este link de recuperação não funcionou',
    invalidLink:
      'Este link de recuperação está incompleto, ou o PartyCast não o tem mais. Abra ou cole o link inteiro de novo.',
    unusable:
      'Este link de recuperação não funciona mais. Ele foi usado, expirou ou foi revogado, ou quem o criou não pode mais criar um. Peça um novo link a alguém da administração de {community}.',
    banned:
      'Este dispositivo está banido de {community}, então não pode recuperar uma participação lá.',
    keyInUse:
      'Este dispositivo já tem outra participação em {community}, então não pode também passar a ser um dispositivo deste membro.',
    keyInUseLeave:
      'Saia primeiro dessa outra participação e depois abra o link de recuperação de novo. Sair remove essa participação do servidor.',
    keyInUseOther: 'Recupere em outro dispositivo.',
    leave: 'Sair de {community}…',
    unsupported:
      '{community} roda uma versão do servidor que não aceita links de recuperação. Peça a quem hospeda para atualizá-lo.',
    mismatch:
      'O servidor no endereço deste link não corresponde à impressão digital dele, então o PartyCast não o contatou mais. O link pode ter sido alterado, ou outra pessoa pode controlar o endereço. Peça a quem administra para enviar o link de novo por outro meio.',
    pinConflict:
      'Este dispositivo conhece {origin} com outra impressão digital. Se quem hospeda reinstalou o servidor, esqueça-o primeiro no menu do servidor; caso contrário, outra pessoa pode controlar o endereço.',
    labelInvalid: 'O servidor não aceitou esse nome de dispositivo. Escolha outro.',
  },
  recoveryLinks: {
    menuLabel: 'Criar um link de recuperação para {name}',
    title: 'Link de recuperação para {name}',
    lede: 'Um link de recuperação devolve a participação de {name} em um novo dispositivo, com apelido, papel e histórico. Crie um só para quem perdeu todos os dispositivos.',
    devices: 'Quando os dispositivos de {name} estiveram ativos pela última vez',
    devicesLoading: 'Carregando os dispositivos de {name}…',
    devicesFailed: 'Não foi possível carregar os dispositivos de {name}. {reason}',
    noDevices: '{name} não tem dispositivos neste servidor.',
    unnamed: 'Dispositivo sem nome',
    today: 'hoje',
    yesterday: 'ontem',
    daysAgo: { one: 'há {count} dia', other: 'há {count} dias' },
    activeWhen: 'Ativo {when}',
    activeOn: 'Ativo pela última vez em {date}',
    neverSeen: 'Não visto desde que o servidor começou a registrar',
    recent:
      'Um dos dispositivos de {name} esteve ativo {when}. Quem perdeu todos os dispositivos não teria estado on-line {when}. Fale com {name} antes de continuar.',
    confirm:
      'Confirmei fora do PartyCast, pessoalmente ou por uma chamada, que estou falando com {name}. Quem abrir este link vai ler e escrever como {name} em {community}.',
    confirmNeeded: 'Primeiro, marque que você está falando com {name}.',
    signOut: 'Desconectar os outros dispositivos de {name}',
    signOutHint:
      'Recomendado: um dispositivo perdido pode estar nas mãos de outra pessoa. Desmarque só se {name} ainda tiver um dispositivo em que confia.',
    lifetime: 'O link funciona por',
    hour: '1 hora',
    day: '24 horas',
    threeDays: '3 dias',
    week: '7 dias',
    replaces: 'Criá-lo revoga qualquer link de recuperação anterior para {name}.',
    create: 'Criar link de recuperação',
    creating: 'Criando…',
    failed: 'O link de recuperação não foi criado. {reason}',
    link: 'Link de recuperação',
    shownOnce:
      'Ele só aparece agora. Copie-o antes de fechar esta janela e envie-o a {name} em particular.',
    worksUntil: 'Ele funciona uma vez, até {date}.',
    willSignOut: 'Abri-lo desconecta os outros dispositivos de {name}.',
    keepsDevices: 'Abri-lo mantém os outros dispositivos de {name} conectados.',
    copyCleared: 'Copiado. O PartyCast o apaga da área de transferência em 10 minutos.',
    unverified:
      'O servidor criou o link, mas a resposta não indicou este servidor, então o PartyCast não o mostra. Revogue-o abaixo e crie outro.',
    done: 'Concluir',
    heading: 'Links de recuperação',
    note: 'Links que ainda podem ser usados. Criar um novo link para um membro revoga o anterior.',
    none: 'Nenhum link de recuperação pode ser usado agora.',
    formerMember: 'Um ex-membro',
    madeBy: 'Criado por {name}',
    madeByHost: 'Criado por quem hospeda',
    expires: 'Expira em {date}',
    signsOut: 'Desconecta os outros dispositivos',
    keeps: 'Mantém os outros dispositivos',
    revoke: 'Revogar',
    revokeLabel: 'Revogar o link de recuperação para {name}',
    revokeTitle: 'Revogar o link de recuperação para {name}?',
    revokeBody: 'O link para de funcionar na hora. Você pode criar um novo depois.',
    revoking: 'Revogando…',
    revokeFailed: 'O link de recuperação não foi revogado. {reason}',
  },
};
