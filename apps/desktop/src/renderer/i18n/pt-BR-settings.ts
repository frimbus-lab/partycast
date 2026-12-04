// Brazilian Portuguese messages of the title bar, the User Settings and one's profile on a
// server.

import type { Dictionary } from './types';

export const ptBRSettings: Pick<Dictionary, 'titleBar' | 'settings' | 'profile'> = {
  titleBar: {
    shortcuts: 'Atalhos de teclado',
  },
  settings: {
    title: 'Configurações de usuário',
    open: 'Configurações de usuário',
    sectionsLabel: 'Seções das configurações',
    close: 'Fechar configurações',
    escape: 'Esc',
    appGroup: 'Configurações do app',
    sections: {
      profile: 'Meu perfil',
      devices: 'Dispositivos',
      appearance: 'Aparência',
      voice: 'Voz e vídeo',
      notifications: 'Notificações',
      keybinds: 'Atalhos',
      language: 'Idioma',
      window: 'Janela',
      updates: 'Atualizações',
      advanced: 'Avançado',
    },
    profile: {
      nickname: 'Apelido padrão',
      nicknameHint:
        'Todo servidor mostra este apelido, a menos que você defina outro para ele. Deixe vazio para digitar um sempre que entrar.',
      save: 'Salvar',
      saved: 'Salvo.',
      saveFailed: 'O apelido não foi salvo. Tente de novo.',
      picture: 'Foto de perfil',
      pictureHint:
        'Todo servidor mostra esta foto, a menos que você escolha outra para ele. O PartyCast guarda o quadrado central, com 512 pixels de largura.',
      choosePicture: 'Escolher uma foto…',
      removePicture: 'Remover foto',
      unconfirmed: {
        nickname:
          'O PartyCast não conseguiu ler seu apelido padrão, então não o está enviando aos seus servidores.',
        picture:
          'O PartyCast não conseguiu ler sua foto padrão, então não a está enviando aos seus servidores.',
        both: 'O PartyCast não conseguiu ler seu apelido e sua foto padrão, então não os está enviando aos seus servidores.',
        noNickname:
          'Agora você não tem apelido padrão. Defina um ou fique sem: os servidores mantêm o apelido que mostram, e entrar em um servidor pede um apelido.',
        noPicture:
          'Agora você não tem foto padrão. Escolha uma ou fique sem: os servidores que usam sua foto padrão deixarão de mostrar uma foto.',
        hasNickname: 'Seu apelido padrão agora é {nickname}. Mantenha-o ou mude-o.',
        hasPicture: 'Mantenha a foto padrão mostrada aqui ou escolha outra.',
        keepOne: 'Manter e usar em todos os servidores',
        keepBoth: 'Manter estes e usar em todos os servidores',
        editNickname: 'Mudar apelido',
        failed: 'Seu perfil padrão não foi mantido. Tente de novo.',
      },
      pictureProblem: {
        tooLarge: 'Essa foto é grande demais: use uma de até 5 MB e 4096 × 4096 pixels.',
        notPicture: 'Esse arquivo não é uma foto PNG, JPEG ou WebP.',
        unreadable: 'Não foi possível ler essa foto. Ela pode estar danificada.',
        failed: 'A foto não foi alterada. Tente de novo.',
      },
    },
    appearance: {
      theme: 'Tema',
      dark: 'Escuro',
      light: 'Claro',
      followSystem: 'Seguir o modo claro ou escuro do sistema',
      darkTheme: 'Tema escuro',
      lightTheme: 'Tema claro',
      remove: 'Remover {name}',
      failed: 'A aparência não foi alterada. Tente de novo.',
      tweaks: 'Ajustes',
      accent: 'Cor de destaque',
      accentReset: 'Usar a do tema',
      uiFont: 'Fonte do texto',
      codeFont: 'Fonte do código',
      fontTheme: 'A do tema ({family})',
      fontSystem: 'A do sistema',
      textSize: 'Tamanho do texto',
      percent: '{value}%',
      density: 'Densidade',
      densityTheme: 'A do tema ({density})',
      cozy: 'Confortável',
      compact: 'Compacta',
      motion: 'Movimento',
      motionSystem: 'Reduzir quando o sistema pedir',
      motionAlways: 'Sempre reduzir',
      files: 'Arquivos de tema',
      import: 'Importar um tema…',
      export: 'Exportar este tema…',
      exported: 'Tema salvo.',
      fileFailed: 'Não foi possível ler ou salvar o arquivo de tema. Tente de novo.',
      invalid: 'Este arquivo não é um tema do PartyCast que ele possa usar:',
      imported: '{name} importado.',
      contrastWarning: {
        one: '{count} par de cores está abaixo do contraste WCAG AA, então algum texto pode ficar difícil de ler:',
        other:
          '{count} pares de cores estão abaixo do contraste WCAG AA, então algum texto pode ficar difícil de ler:',
      },
      contrastPair: '{foreground} sobre {background}: {actual}:1, precisa de {ratio}:1',
      fonts: 'Suas fontes',
      fontsHint:
        'Adicione arquivos WOFF2, TrueType ou OpenType deste computador, de até 10 MB cada. O PartyCast nunca carrega fontes da internet.',
      noFonts: 'Nenhuma fonte adicionada ainda.',
      addFont: 'Adicionar uma fonte…',
      removeFont: 'Remover {family}',
      fontProblem: {
        tooLarge: 'Essa fonte tem mais de 10 MB.',
        notFont: 'Esse arquivo não é uma fonte WOFF2, TrueType ou OpenType.',
        unreadable: 'Esse arquivo de fonte está danificado e não pôde ser lido.',
        noFamily: 'Essa fonte não tem um nome de família que o PartyCast possa usar.',
        tooMany: 'Você já adicionou 40 fontes, o máximo que o PartyCast guarda. Remova uma antes.',
      },
    },
    voice: {
      lede: 'O microfone, os alto-falantes e a câmera que o PartyCast usa no chat de voz. “Padrão do sistema” segue as configurações do seu computador.',
      microphone: 'Microfone',
      speaker: 'Alto-falantes',
      camera: 'Câmera',
      systemDefault: 'Padrão do sistema',
      unnamed: 'Dispositivo {number}',
      notConnected: '{label} (desconectado)',
      missing:
        '{label} está desconectado, então o PartyCast usa o padrão do sistema até ele voltar.',
      denied: {
        microphone:
          'O PartyCast não tem permissão para usar seu microfone, então não consegue mostrar os nomes dos microfones. Permita nas configurações de privacidade do sistema e abra esta seção de novo.',
        speaker:
          'Os alto-falantes só aparecem com nome quando o PartyCast pode usar seu microfone. Permita nas configurações de privacidade do sistema e abra esta seção de novo.',
        camera:
          'O PartyCast não tem permissão para usar sua câmera, então não consegue mostrar os nomes das câmeras. Permita nas configurações de privacidade do sistema e abra esta seção de novo.',
      },
      unknown: 'Dispositivo sem nome',
      loading: 'Procurando seus dispositivos…',
      failed: 'O dispositivo não foi alterado. Tente de novo.',
    },
    notifications: {
      lede: 'Como cada servidor notifica você neste dispositivo. Um canal pode seguir o servidor ou escolher o próprio nível no menu dele.',
      none: 'Entre num servidor para escolher como ele notifica você.',
      level: 'Notificações de {server}',
    },
    keybinds: {
      lede: 'Estes atalhos funcionam em qualquer lugar do PartyCast. Mudá-los chega numa versão futura.',
    },
    language: {
      label: 'Idioma',
      system: 'Igual ao sistema ({language})',
      failed: 'O idioma não foi alterado. Tente de novo.',
    },
    advanced: {
      logs: 'Registros',
      logsHint: 'Avisos e erros do PartyCast, para anexar a um relato de problema.',
      openLogs: 'Abrir pasta de registros',
      logsFailed: 'Não foi possível abrir a pasta de registros.',
      about: 'Sobre o PartyCast',
      version: 'Versão',
      versionUnknown: 'Desconhecida',
      settingsFormat: 'Formato do arquivo de configurações: versão {version}',
      identity: 'Identidade',
      identityProtected:
        'Sua identidade neste dispositivo está protegida pelo chaveiro do sistema.',
      identityUnprotected:
        'Nenhum chaveiro do sistema foi encontrado, então sua identidade está guardada sem criptografia neste dispositivo. Quem puder ler seus arquivos pode agir como você nos seus servidores.',
      identityFailed:
        'Não foi possível carregar a identidade deste dispositivo. Reinicie o PartyCast para tentar de novo.',
    },
  },
  profile: {
    open: 'Seu perfil aqui…',
    title: 'Seu perfil em {server}',
    nickname: 'Apelido',
    nicknameFollows: 'Seu apelido padrão, {nickname}.',
    nicknameNoDefault: '{nickname}. Você não tem um apelido padrão para usar no lugar.',
    setNickname: 'Definir um apelido para este servidor',
    nicknameLabel: 'Apelido neste servidor',
    nicknameHint: 'Até 32 caracteres. Só este servidor vê.',
    picture: 'Foto',
    pictureFollows: 'Sua foto padrão.',
    pictureNoDefault:
      'Sua foto padrão. Você não tem uma, então este servidor mostra suas iniciais.',
    choosePicture: 'Escolher uma foto para este servidor…',
    useDefault: 'Usar meu padrão',
    useDefaultNone: 'Usar meu padrão (sem foto)',
    nicknamePaused:
      'Seu apelido padrão está pausado até você mantê-lo em Meu perfil, então este servidor continua com {nickname}.',
    picturePaused:
      'Sua foto padrão está pausada até você mantê-la em Meu perfil, então este servidor continua com a foto que tem.',
    defaultPaused: 'Voltar ao seu padrão está pausado até você mantê-lo em Meu perfil.',
    pictureRefused:
      '{server} não aceitou a foto que você escolheu ao entrar, então mostra sua foto padrão.',
    pictureRefusedNone:
      '{server} não aceitou a foto que você escolheu ao entrar. Você não tem foto padrão, então ele mostra suas iniciais.',
    pictureRefusedPaused:
      '{server} não aceitou a foto que você escolheu ao entrar. Ele recebe sua foto padrão quando você mantiver uma em Meu perfil.',
    pictureNotSent:
      'Não foi possível enviar a {server} a foto que você escolheu ao entrar. Escolha de novo em Seu perfil aqui.',
    nicknameTaken:
      'Alguém em {server} já usa seu apelido padrão, então lá você mantém o apelido que já tem. Escolha outro em Seu perfil aqui.',
    saved: 'Salvo.',
    failed: 'Seu perfil aqui não foi alterado. Tente de novo.',
    syncFailed: 'Não foi possível enviar seu perfil padrão a este servidor. {reason}',
    done: 'Concluir',
  },
};
