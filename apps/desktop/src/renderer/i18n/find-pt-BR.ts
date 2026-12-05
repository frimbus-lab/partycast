// Mensagens em português para encontrar as coisas: a busca rápida (Ctrl+K), a busca nas
// Configurações de usuário e as palavras a mais pelas quais cada configuração pode ser
// encontrada (settings/search/catalog.ts). As palavras são o que as pessoas digitam, não
// uma tradução da lista em inglês.

import type { Dictionary } from './types';

export const findPtBR: Pick<Dictionary, 'switcher' | 'settingsSearch' | 'settingWords'> = {
  switcher: {
    title: 'Ir para um canal, servidor ou configuração',
    label: 'Canal, servidor ou configuração',
    placeholder: 'Para onde? Digite um canal, servidor ou configuração',
    prefixes:
      'Comece com # para canais de texto, ! para canais de voz, * para servidores, > para configurações.',
    results: 'Resultados',
    empty: 'Nada encontrado.',
    server: 'Servidor',
    voice: 'canal de voz',
    setting: 'Configurações · {section}',
    unread: 'não lido',
  },
  settingsSearch: {
    label: 'Buscar nas configurações',
    placeholder: 'Buscar configurações',
    results: 'Configurações encontradas',
    count: {
      one: '{count} configuração encontrada',
      other: '{count} configurações encontradas',
    },
    none: 'Nenhuma configuração encontrada',
    labels: {
      linkedDevices: 'Seus dispositivos',
      serverNotifications: 'Notificações de cada servidor',
    },
    hidden: {
      theme:
        'Enquanto o PartyCast segue o modo do sistema, você escolhe um tema escuro e um claro. Desligue isto para escolher um tema só.',
      schemeThemes: 'Ligue isto para escolher um tema escuro e um claro que sigam o sistema.',
      pushKey:
        'A tecla serve para apertar para falar e apertar para silenciar: escolha um deles antes.',
      releaseDelay: 'O atraso ao soltar vale para apertar para falar: escolha esse modo antes.',
      soundVolume: 'Ligue os sons para mudar o volume deles.',
      automaticUpdates:
        'Esta cópia do PartyCast não se atualiza sozinha; esta seção diz como atualizá-la.',
    },
  },
  settingWords: {
    nickname: 'nome, nome de exibição, nick, usuário',
    picture: 'avatar, foto, foto de perfil, imagem',
    linkedDevices: 'dispositivos, sessões, computadores, sair, desconectar, renomear dispositivo',
    linkDevice:
      'vincular, parear, QR code, código QR, novo computador, adicionar dispositivo, sincronizar',
    followSystem:
      'modo escuro, modo claro, modo noturno, tema do sistema, tema automático, dark mode',
    theme: 'cores, visual, escuro, claro',
    darkTheme: 'modo escuro, noturno',
    lightTheme: 'modo claro, diurno',
    accent: 'cor, destaque, cor principal',
    uiFont: 'fonte, letra, tipografia',
    codeFont: 'monoespaçada, código, fonte de código',
    textSize: 'tamanho da fonte, tamanho da letra, zoom, letra maior, letra menor, escala',
    density: 'compacto, confortável, espaçamento',
    motion: 'animações, reduzir movimento, acessibilidade',
    themeFiles: 'importar tema, exportar tema, tema personalizado, json',
    fonts: 'fonte personalizada, adicionar fonte, instalar fonte',
    microphone: 'mic, entrada de áudio, headset, fone com microfone',
    speaker: 'saída de áudio, fones, fone de ouvido, caixas de som, alto-falantes',
    camera: 'webcam, vídeo, cam',
    cameraBlur: 'desfoque, desfocar, fundo desfocado, blur, privacidade, esconder o quarto, webcam',
    inputMode:
      'detecção de voz, ativação por voz, push to talk, PTT, apertar para silenciar, microfone aberto',
    pushKey: 'tecla PTT, tecla de atalho, tecla de falar, tecla de silenciar',
    releaseDelay: 'atraso do PTT, segurar, corte, fim da fala',
    sounds: 'avisos sonoros, som de entrada, som de saída, bipes',
    soundVolume: 'volume dos avisos, altura',
    serverNotifications: 'silenciar servidor, alertas, menções, avisos, notificar',
    shortcuts: 'teclas de atalho, atalhos de teclado, teclado, hotkeys',
    language: 'língua, tradução, inglês, português, language',
    closeToTray: 'bandeja, minimizar, segundo plano, continuar aberto, área de notificação',
    checkUpdates: 'atualizar, nova versão',
    automaticUpdates: 'atualização automática, atualizar sozinho',
    logs: 'relatório de erro, bug, depuração, registros, diagnóstico',
    recoveryPhrase:
      'backup, cópia de segurança, doze palavras, 12 palavras, restaurar, recuperar conta, dispositivo perdido, 2FA',
    version: 'sobre, build, compilação',
  },
};
