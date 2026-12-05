// Mensagens de voz em português do Brasil; pt-BR.ts as monta como `voice`.

import type { Dictionary } from './types';

export const voicePtBR: Dictionary['voice'] = {
  channels: 'Canais de voz',
  create: 'Criar um canal de voz',
  channel: {
    join: 'Entrar em {name}',
    here: '{name}, você está aqui',
    people: { one: '{count} pessoa', other: '{count} pessoas' },
  },
  member: {
    muted: 'Microfone desligado',
    deafened: 'Áudio desligado',
    volume: 'Volume de {name}',
    sharing: 'Compartilhando a tela',
    camera: 'Câmera ligada',
  },
  volume: {
    title: 'Volume de {name}',
    value: '{value}%',
    reset: 'Voltar para 100%',
    done: 'Pronto',
  },
  panel: {
    label: 'Voz',
    joining: 'Entrando na voz…',
    connected: 'Voz conectada',
    reconnecting: 'Reconectando a voz…',
    where: '{channel} · {server}',
    mute: 'Desligar microfone',
    unmute: 'Ligar microfone',
    deafen: 'Desligar áudio',
    undeafen: 'Ligar áudio',
    leave: 'Sair da voz',
    pushToTalk: 'Segure {key} para falar',
    talking: 'Falando',
    pushToMute: 'Segure {key} para silenciar',
    keyMuting: 'Silenciado enquanto {key} está pressionada',
    keyLatched: 'Ainda silenciado: aperte {key} uma vez para voltar a falar',
    listenOnly: 'Neste canal você só pode ouvir',
    dismiss: 'Dispensar',
  },
  problem: {
    channel_gone: 'O canal de voz foi excluído.',
    removed: 'Você foi desconectado da voz.',
    replaced: 'Você entrou neste canal de voz em outro dispositivo.',
    lost: 'A conexão de voz caiu.',
    media_unreachable:
      'Não foi possível alcançar o servidor de voz. Se continuar acontecendo, avise quem hospeda.',
    microphone:
      'Não foi possível abrir seu microfone, então ele ficou desligado. Confira em Configurações > Voz e vídeo.',
    feature_disabled: 'Este servidor não oferece mais voz.',
    share: {
      denied:
        'Seu sistema não deixou o PartyCast capturar a tela, então o compartilhamento não começou.',
      sourceGone: 'A janela que você escolheu fechou antes de poder ser compartilhada.',
      disconnected: 'A voz desconectou antes de o compartilhamento começar.',
      full: 'Quatro pessoas já estavam compartilhando neste canal, então o compartilhamento não começou.',
      publish: 'Não foi possível enviar o compartilhamento ao servidor de voz.',
      timeout:
        'O compartilhamento demorou demais para começar e foi interrompido. Tente compartilhar de novo.',
    },
    nothingToShare: 'Não há tela nem janela para compartilhar.',
    camera: 'Não foi possível ligar a câmera. Confira em Configurações > Voz e vídeo.',
    cameraGone: 'A câmera foi desconectada e desligou.',
    cameraPaused: 'A câmera desligou enquanto a voz reconectava.',
    refused: 'Não foi possível entrar na voz. {reason}',
    appAudio: {
      unsupported:
        'Este sistema não consegue capturar o som de um único aplicativo. Seu compartilhamento continua sem som.',
      missing:
        'O auxiliar de captura do PartyCast está faltando, então o som do aplicativo não é compartilhado. Reinstalar o PartyCast resolve. Seu compartilhamento continua sem som.',
      windowNotFound:
        'A janela fechou antes que o som dela pudesse ser capturado. Seu compartilhamento continua sem som.',
      ownProcess:
        'O som dessa janela incluiria o próprio chat de voz do PartyCast, então não é compartilhado. Seu compartilhamento continua sem som.',
      accessDenied:
        'O Windows não deixou o PartyCast capturar o som desse aplicativo. Ele pode estar rodando como administrador. Seu compartilhamento continua sem som.',
      activationFailed:
        'O Windows não conseguiu começar a capturar o som desse aplicativo. Seu compartilhamento continua sem som.',
      streamFailed:
        'A captura do som do aplicativo parou de funcionar. Seu compartilhamento continua sem som.',
      targetExited:
        'O aplicativo que você compartilhou foi fechado, então o som dele parou. Seu compartilhamento continua sem som.',
      crashed:
        'O auxiliar de captura parou inesperadamente. Seu compartilhamento continua sem som.',
      stalled: 'O auxiliar de captura parou de responder. Seu compartilhamento continua sem som.',
      protocol:
        'O auxiliar de captura enviou algo que o PartyCast não esperava, então foi interrompido. Seu compartilhamento continua sem som.',
      notChosen:
        'O som do aplicativo não ficou pronto a tempo. Compartilhe de novo para incluí-lo. Seu compartilhamento continua sem som.',
    },
  },
  share: {
    start: 'Compartilhar a tela',
    stop: 'Parar de compartilhar',
    starting: 'Iniciando o compartilhamento…',
    titleBar: 'Compartilhando a tela',
    sharing: 'Você está compartilhando a tela',
    sharingAudio: 'Você está compartilhando a tela e o áudio',
    sharingApp: 'Você está compartilhando a tela e o som de {app}',
    full: 'Quatro pessoas já estão compartilhando neste canal',
    quality: 'Qualidade',
    qualities: {
      standard: 'Equilibrada, 8 Mbps',
      high: 'Alta, 12 Mbps',
      highest: 'Máxima, 20 Mbps',
    },
    health: {
      software:
        'O processador está codificando este compartilhamento no lugar da placa de vídeo, o que pode deixar um jogo mais lento.',
      cpu: 'Seu computador está ocupado demais para enviar este compartilhamento com todos os detalhes.',
      bandwidth: 'Sua conexão não consegue enviar este compartilhamento com todos os detalhes.',
      lower: 'Uma qualidade menor pode ajudar.',
      lowest: {
        software: 'Atualizar o driver da placa de vídeo pode fazer com que ela volte a codificar.',
        cpu: 'Fechar outros aplicativos pode ajudar.',
        bandwidth: 'Outros envios na sua conexão podem estar tomando o que ele precisa.',
      },
    },
  },
  picker: {
    title: 'Compartilhar um jogo, janela ou tela',
    subtitle: 'Escolha o que a sala vê, o que ouve e a qualidade que você envia.',
    close: 'Fechar',
    source: 'Escolha uma fonte',
    sourceHint: 'Jogos são janelas: escolha a janela do jogo.',
    kinds: 'Tipos de fonte',
    windows: 'Janelas',
    screens: 'Telas',
    none: 'Nada deste tipo para compartilhar.',
    audio: 'Compartilhar áudio',
    audioHint: 'O que a sala ouve junto com a imagem.',
    system: 'Todo o som do sistema',
    systemHint:
      'Tudo o que seu computador toca, inclusive o chat de voz, então os outros podem se ouvir.',
    silent: 'Não compartilhar som',
    silentHint: 'Enviar só o vídeo',
    audioNotAllowed: 'Este servidor não permite compartilhar áudio.',
    audioUnsupported: 'Compartilhar o áudio do computador ainda não está disponível neste sistema.',
    app: 'Só {app}',
    appGeneric: 'Só este aplicativo',
    appHint: 'Só o som deste aplicativo. O chat de voz e outros aplicativos não são ouvidos.',
    appScreen: 'Escolha uma janela para compartilhar o som de um único aplicativo.',
    appUnsupported:
      'Compartilhar o som de um único aplicativo está disponível só no Windows, por enquanto.',
    appOldWindows:
      'Compartilhar o som de um único aplicativo precisa do Windows 10 versão 2004 ou mais recente.',
    appMissing:
      'Compartilhar o som de um único aplicativo precisa do auxiliar de captura do PartyCast, que está faltando. Reinstalar o PartyCast resolve.',
    quality: 'Qualidade da transmissão',
    qualityHint: 'Full HD · 60 qps',
    presets: {
      standard: { name: 'Equilibrada', hint: 'o padrão · ~{hourly}\u00a0GB/h de envio' },
      high: {
        name: 'Alta',
        hint: 'mais nítida em movimento rápido · ~{hourly}\u00a0GB/h de envio',
      },
      highest: {
        name: 'Máxima',
        hint: 'precisa de ~{upload}\u00a0Mbps de envio · ~{hourly}\u00a0GB/h de envio',
      },
    },
    mbps: '{value} Mbps',
    qualityNote:
      'Toda predefinição envia Full HD a 60 qps. A taxa de bits define quanto detalhe sobrevive ao movimento rápido e quanto você envia.',
    summary: '{source} · {mbps} Mbps · {height}p{rate}',
    nothingChosen: 'Escolha uma fonte para entrar ao vivo',
    cancel: 'Cancelar',
    share: 'Entrar ao vivo',
    starting: 'Iniciando o compartilhamento…',
    startingHint: 'Capturando e conectando ao servidor de voz. Isso pode levar alguns segundos.',
    failed: 'O compartilhamento não começou',
    reasons: {
      denied:
        'Seu sistema não deixou o PartyCast capturar a tela. Confira se o PartyCast pode gravar a tela e escolha de novo.',
      sourceGone:
        'A janela que você escolheu fechou antes de poder ser compartilhada. Escolha outra, ou abra-a de novo antes.',
      disconnected:
        'A conexão de voz caiu antes de o compartilhamento começar. Entre na voz de novo para compartilhar.',
      full: 'Quatro pessoas começaram a compartilhar neste canal antes. Escolha de novo quando alguém parar.',
      publish:
        'O servidor de voz não conseguiu receber o compartilhamento. Confira sua conexão e escolha de novo.',
    },
    again: 'Escolher de novo',
  },
  camera: {
    on: 'Ligar a câmera',
    off: 'Desligar a câmera',
    starting: 'Ligando a câmera…',
    stopping: 'Desligando a câmera…',
    preview: 'Sua câmera',
    titleBar: 'Câmera ligada',
  },
  watch: {
    video: { screen: 'tela de {name}', camera: 'câmera de {name}' },
    watch: 'Assistir à {video}',
    stop: 'Parar de assistir à {video}',
    focus: 'Destacar a {video}',
    all: 'Voltar à grade',
    waiting: 'Aguardando a imagem…',
    full: 'Você pode assistir a até {count} vídeos ao mesmo tempo. Pare de assistir a um para assistir a outro.',
    strained:
      'Sua conexão pode não dar conta de {count} vídeos a {rate} Mbps. Se travarem, pare de assistir a um.',
  },
  view: {
    title: 'Sala de voz',
    open: 'Sala de voz',
    back: 'Voltar ao chat',
    people: 'Pessoas em {channel}',
    streams: { one: 'Assistindo a {count} vídeo', other: 'Assistindo a {count} vídeos' },
    alsoLive: 'Também ao vivo',
    you: 'você',
    speaking: 'falando',
    live: 'AO VIVO',
    controls: 'Controles de voz',
    settings: 'Configurações de voz',
    dismiss: 'Dispensar',
    devices: {
      microphone: 'Escolher um microfone',
      speaker: 'Escolher alto-falantes',
      default: 'Padrão do sistema',
      unnamed: 'Dispositivo sem nome',
    },
  },
  stream: {
    mute: 'Silenciar a {video}',
    unmute: 'Ativar o som da {video}',
    muted: 'SEM SOM',
    silent: 'A {video} não tem som',
    volume: 'Volume da {video}',
    volumeValue: '{value}%',
    fullscreen: 'Assistir à {video} em tela cheia',
    exitFullscreen: 'Sair da tela cheia',
    quality: 'Conexão da {video}: {level}',
    levels: { measuring: 'medindo', good: 'boa', fair: 'razoável', poor: 'ruim' },
    bitrate: 'Taxa de bits',
    size: 'Tamanho',
    frameRate: 'Taxa de quadros',
    loss: 'Perda',
    mbps: '{value} Mbps',
    pixels: '{width} × {height}',
    fps: '{value} qps',
    percent: '{value}%',
    none: '—',
  },
  preview: {
    title: 'Sua tela',
    note: 'Só você vê esta prévia, sem som.',
    hide: 'Ocultar prévia',
    show: 'Mostrar prévia',
  },
  stats: {
    title: 'Voz',
    quality: 'Qualidade',
    roundTrip: 'Ida e volta',
    jitter: 'Variação',
    sentLoss: 'Perda no envio',
    receivedLoss: 'Perda no recebimento',
    percent: '{value}%',
    qualities: {
      excellent: 'Excelente',
      good: 'Boa',
      poor: 'Ruim',
      lost: 'Perdida',
      unknown: 'Medindo…',
    },
  },
  audience: {
    count: { one: '{count} assistindo', other: '{count} assistindo' },
    nobody: 'Ninguém está assistindo ainda',
  },
  sounds: {
    title: 'Sons',
    on: 'Tocar sons na voz',
    hint: 'Um toque curto quando você entra ou sai, quando outros entram ou saem do seu canal e quando você silencia o microfone. Com o áudio desligado, só a saída toca.',
    volume: 'Volume dos sons',
    failed: 'A configuração de sons não foi alterada. Tente de novo.',
  },
  input: {
    mode: 'Modo de entrada',
    voiceActivity: 'Detecção de voz',
    voiceActivityHint: 'Seu microfone abre quando você fala.',
    pushToTalk: 'Apertar para falar',
    pushToTalkHint: 'Seu microfone abre só enquanto você segura a tecla, com o PartyCast em foco.',
    pushToMute: 'Apertar para silenciar',
    pushToMuteHint:
      'Seu microfone abre quando você fala e fecha enquanto você segura a tecla, com o PartyCast em foco. Se o PartyCast perder o foco enquanto você a segura, você continua silenciado até apertar a tecla de novo.',
    key: 'Tecla de apertar para falar',
    muteKey: 'Tecla de apertar para silenciar',
    delay: 'Atraso ao soltar',
    delayHint:
      'Quanto tempo seu microfone continua aberto depois que você solta a tecla, para não cortar o fim de uma palavra.',
    delayValue: '{value} ms',
    delayOff: 'Desligado',
    change: 'Trocar tecla',
    press: 'Aperte uma tecla… (Esc cancela)',
    failed: 'A configuração de entrada não foi alterada. Tente de novo.',
  },
  keys: {
    Backquote: '`',
    Space: 'Espaço',
    ControlLeft: 'Ctrl esquerdo',
    ControlRight: 'Ctrl direito',
    ShiftLeft: 'Shift esquerdo',
    ShiftRight: 'Shift direito',
    AltLeft: 'Alt esquerdo',
    AltRight: 'Alt direito',
    CapsLock: 'Caps Lock',
  },
};
