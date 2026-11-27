// Brazilian Portuguese messages of the title bar and the User Settings.

import type { Dictionary } from './types';

export const ptBRSettings: Pick<Dictionary, 'titleBar' | 'settings'> = {
  titleBar: {
    shortcuts: 'Atalhos de teclado',
  },
  settings: {
    title: 'Configurações de usuário',
    open: 'Configurações de usuário',
    sectionsLabel: 'Seções das configurações',
    close: 'Fechar configurações',
    escape: 'Esc',
    sections: {
      profile: 'Meu perfil',
      appearance: 'Aparência',
      voice: 'Voz e vídeo',
      notifications: 'Notificações',
      keybinds: 'Atalhos',
      language: 'Idioma',
      advanced: 'Avançado',
    },
    profile: {
      nickname: 'Apelido padrão',
      nicknameHint:
        'Preenche seu apelido quando você entra num servidor. Deixe vazio para digitar um a cada vez.',
      save: 'Salvar',
      saved: 'Salvo.',
      saveFailed: 'O apelido não foi salvo. Tente de novo.',
      picture: 'Foto de perfil',
      pictureLater:
        'Fotos de perfil chegam numa versão futura. Até lá, as pessoas veem suas iniciais.',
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
      later:
        'A escolha de microfone, alto-falantes e câmera chega com o chat de voz. Só então o PartyCast pede acesso ao microfone e à câmera.',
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
      about: 'Sobre as configurações deste dispositivo',
      version: 'Versão das configurações',
    },
  },
};
