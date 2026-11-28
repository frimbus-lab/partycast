// The tray's words, in the app's language (ADR 0014).

import type { Locale } from '../../shared/locale';

export const trayWords = {
  en: {
    app: 'PartyCast',
    open: 'Open PartyCast',
    mute: 'Mute',
    deafen: 'Deafen',
    checkForUpdates: 'Check for updates',
    checking: 'Checking for updates…',
    downloading: (percent: number) => `Downloading update ${percent}%`,
    restartToUpdate: 'Restart to update',
    updateTo: (version: string) => `Update to ${version}`,
    quit: 'Quit PartyCast',
    microphoneLive: 'Microphone on',
    screenLive: 'Sharing your screen',
    cameraLive: 'Camera on',
  },
  'pt-BR': {
    app: 'PartyCast',
    open: 'Abrir o PartyCast',
    mute: 'Desligar microfone',
    deafen: 'Desligar áudio',
    checkForUpdates: 'Procurar atualizações',
    checking: 'Procurando atualizações…',
    downloading: (percent: number) => `Baixando a atualização ${percent}%`,
    restartToUpdate: 'Reiniciar para atualizar',
    updateTo: (version: string) => `Atualizar para a ${version}`,
    quit: 'Sair do PartyCast',
    microphoneLive: 'Microfone ligado',
    screenLive: 'Compartilhando sua tela',
    cameraLive: 'Câmera ligada',
  },
} satisfies Record<Locale, unknown>;
