// Mensagens em português do Brasil para links de exibição (voice.md §8): convidar
// visitantes a assistir a uma tela compartilhada no navegador, o link enquanto existe,
// como terminou e a marca que os outros no canal de voz veem. pt-BR.ts monta como `watchLink`.

import type { Dictionary } from './types';

export const watchLinkPtBR: Dictionary['watchLink'] = {
  invite: 'Convidar para assistir no navegador',
  live: 'Assistindo no navegador: {count} de {max}',
  title: 'Assistir no navegador',
  intro:
    'Qualquer pessoa com o link pode assistir à sua tela compartilhada num navegador, sem o PartyCast e sem conta, até você parar a exibição na web ou parar de compartilhar.',
  receive: 'Os visitantes vão receber',
  picture: {
    modest: 'Sua tela compartilhada, em 720p e 30 quadros por segundo.',
    full: 'Sua tela compartilhada, na qualidade em que você compartilha.',
  },
  fullQuality: 'Enviar aos visitantes a qualidade total',
  fullQualityHint:
    'Seu computador codifica e envia a tela uma segunda vez para os visitantes. A qualidade total usa mais dos dois.',
  sound: {
    none: 'Sem som da sua tela: ela não leva nenhum.',
    app: 'Os visitantes ouvem {app}',
    appHint: 'Só o som desse aplicativo, nada mais do que o seu computador toca.',
    computer: 'Os visitantes ouvem o som do seu computador',
    computerHint:
      'É tudo o que o seu computador toca, inclusive a chamada de voz: os visitantes ouviriam os outros membros deste canal de voz, e qualquer notificação ou outro som.',
  },
  microphone: 'Os visitantes ouvem meu microfone',
  microphoneHint:
    'Só enquanto ele estiver ligado na voz: silenciado, ensurdecido ou sem a tecla pressionada, os visitantes não ouvem nada dele.',
  listenOnly: 'Você só pode ouvir na voz, então os visitantes não vão ouvir seu microfone.',
  never:
    'Os visitantes nunca veem o canal de voz, os outros membros, as câmeras deles nem o chat, e nunca ouvem o microfone dos outros membros.',
  neverSeen:
    'Os visitantes nunca veem o canal de voz, os outros membros, as câmeras deles nem o chat.',
  create: 'Criar link',
  creating: 'Criando o link…',
  link: 'Link para os visitantes',
  copy: 'Copiar',
  copied: 'Copiado',
  copyFailed: 'Não foi possível copiar o link. Selecione e copie você mesmo.',
  linkHint:
    'Qualquer pessoa com este link pode assistir. Compartilhe só com quem você quer que assista.',
  watching: '{count} de {max} visitantes assistindo',
  nobody: 'Ninguém está assistindo ainda.',
  guests: 'Visitantes assistindo',
  guest: 'visitante',
  reconnecting: 'Reconectando a exibição na web… A imagem pode congelar para os visitantes.',
  stop: 'Parar a exibição na web',
  done: 'Concluir',
  cancel: 'Cancelar',
  ended: {
    stopped: 'A exibição na web terminou.',
    ended: 'O servidor encerrou a exibição na web.',
    lost: 'A exibição na web parou: a conexão dela caiu e não pôde ser restaurada.',
  },
  newAddress: 'Um novo link tem um novo endereço; o antigo não funciona mais.',
  failed: {
    unreachable:
      'Não foi possível iniciar a exibição na web: a transmissão não pôde ser alcançada.',
    feature_disabled: 'Este servidor não oferece exibição na web.',
    forbidden: 'Seu cargo não pode convidar pessoas para assistir.',
    not_sharing: 'O servidor ainda não vê sua tela compartilhada. Tente de novo em instantes.',
    refused: 'Não foi possível criar o link: {reason}',
  },
  health: {
    full: 'Os visitantes no navegador aumentam a carga: enviar 720p a eles, ou parar a exibição na web, alivia.',
    modest: 'Os visitantes no navegador aumentam a carga: parar a exibição na web alivia.',
  },
  mark: {
    text: 'Na web · {count}',
    label: 'Também aberta a visitantes no navegador: {count} assistindo',
  },
};
