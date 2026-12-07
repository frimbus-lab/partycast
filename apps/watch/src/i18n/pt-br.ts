import type { Strings } from './strings';

export const ptBr: Strings = {
  loading: 'Abrindo a transmissão…',
  invalid: {
    title: 'Este link está incompleto',
    body: 'Falta o código no link, ou parte dele foi cortada. Peça o link inteiro a quem está compartilhando e abra de novo.',
  },
  name: {
    title: 'Assistir a uma transmissão',
    body: 'Dá para assistir sem conta e sem instalar nada. Nada fica salvo neste aparelho.',
    label: 'Seu nome',
    hint: 'Quem está compartilhando vê esse nome enquanto você assiste.',
    submit: 'Assistir',
    empty: 'Digite um nome para assistir.',
    long: 'Use no máximo 32 caracteres.',
    hidden:
      'Alguns desses caracteres não aparecem ou invertem o texto. Use letras, números, espaços, pontuação e emoji.',
    blank: 'Digite um nome que dê para ver.',
    refused: 'O servidor não aceitou esse nome. Tente outro.',
  },
  connecting: { title: 'Conectando…', body: 'Preparando a transmissão.' },
  unknown: {
    title: 'Este link não funciona',
    body: 'A transmissão pode ter terminado, ou o link foi copiado pela metade. Peça um link novo a quem está compartilhando.',
  },
  full: {
    title: 'A transmissão está cheia',
    body: 'Já há tantos convidados assistindo quanto este servidor permite. Tente de novo daqui a pouco.',
  },
  disabled: {
    title: 'Assistir pelo navegador está desligado',
    body: 'Este servidor não oferece isso agora. Fale com quem está compartilhando.',
  },
  limited: {
    title: 'Tentativas demais',
    body: 'Espere um minuto e tente de novo.',
  },
  unreachable: {
    title: 'Não foi possível chegar à transmissão',
    body: 'Confira sua conexão com a internet e tente de novo.',
  },
  ended: (show) => ({
    title: 'A transmissão terminou',
    body: show
      ? `${show.nickname} parou de compartilhar ou encerrou o link. Obrigado por assistir.`
      : 'Quem estava compartilhando parou ou encerrou o link.',
  }),
  lost: {
    title: 'A conexão caiu',
    body: 'Não foi possível restabelecê-la. Confira sua conexão com a internet e tente de novo.',
  },
  retry: 'Tentar de novo',
  stage: {
    title: (show) => `Tela de ${show.nickname} em ${show.serverName}`,
    waiting: (show) => `Conectado. Esperando a imagem de ${show.nickname}…`,
    watching: (show) => `Assistindo à tela de ${show.nickname}.`,
    paused: (show) =>
      `A imagem de ${show.nickname} parou. A transmissão termina se ${show.nickname} não voltar a compartilhar em até um minuto.`,
    reconnecting: 'A conexão caiu. Reconectando…',
    sound: 'Ligar o som',
  },
  controls: {
    group: 'Reprodução',
    mute: 'Silenciar',
    unmute: 'Ativar som',
    volume: 'Volume',
    fullscreen: 'Tela cheia',
    exitFullscreen: 'Sair da tela cheia',
    pictureInPicture: 'Picture-in-picture',
  },
  licenses: 'Licenças de terceiros',
};
