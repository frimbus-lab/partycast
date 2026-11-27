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
      failed: 'O tema não foi alterado. Tente de novo.',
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
