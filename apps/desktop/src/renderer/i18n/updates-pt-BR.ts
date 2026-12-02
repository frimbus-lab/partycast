// Brazilian Portuguese messages of updates and the window's background behaviour.

import type { Dictionary } from './types';

export const updatesPtBR: Dictionary['updates'] = {
  lede: 'O PartyCast só se atualiza pelas versões publicadas no GitHub. Procurar não envia nada sobre você.',
  version: 'Versão',
  channel: 'Canal de versões',
  stable: 'Estável',
  lastChecked: 'Última verificação',
  never: 'Ainda não',
  latest: 'Versão mais recente',
  upToDate: 'O PartyCast está atualizado.',
  checking: 'Procurando atualizações…',
  available: 'A versão {version} está disponível.',
  downloading: 'Baixando a versão {version}… {percent}%',
  ready:
    'A versão {version} está pronta. Ela é instalada quando você reiniciar o PartyCast ou sair dele.',
  installing: 'Instalando a atualização…',
  checkFailed: 'Não foi possível procurar atualizações. Verifique sua conexão e tente de novo.',
  downloadFailed: 'Não foi possível baixar a atualização. Tente de novo.',
  installFailed:
    'Não foi possível instalar a versão {version}. Reinicie o PartyCast para tentar de novo ou baixe-a na página da versão.',
  check: 'Procurar atualizações',
  update: 'Atualizar',
  restart: 'Reiniciar para atualizar',
  download: 'Baixar',
  releaseNotes: 'Notas da versão no GitHub',
  automatic: 'Atualizar automaticamente',
  automaticHint:
    'Baixa as versões novas em segundo plano e as instala quando o PartyCast abre ou reinicia, nunca durante uma chamada.',
  manualMac:
    'No macOS, o PartyCast avisa quando sai uma versão nova, e você mesmo a instala: baixe-a na página da versão e substitua o app em Aplicativos.',
  manualPackage:
    'O PartyCast foi instalado pelo gerenciador de pacotes, então ele avisa quando sai uma versão nova, e você a instala do mesmo jeito: baixe o pacote do seu sistema na página da versão e instale-o por cima deste.',
  unavailable:
    'Esta cópia do PartyCast não consegue procurar atualizações. Baixe as versões novas na página de versões.',
  openReleases: 'Abrir a página de versões',
  development: 'As atualizações ficam desligadas nas versões de desenvolvimento.',
  failed: 'A configuração não foi alterada. Tente de novo.',
  window: {
    closeToTray: 'Manter o PartyCast aberto quando eu fechar a janela',
    closeToTrayHint:
      'O PartyCast fica na área de notificação, ou na barra de menus no macOS, e as chamadas e notificações continuam. Saia dele por lá. Onde a área de trabalho não tem bandeja do sistema, fechar a janela encerra o PartyCast.',
  },
  titleBar: {
    restart: 'Reiniciar para atualizar',
    available: 'Atualização disponível',
  },
  launch: {
    checking: 'Procurando atualizações…',
    downloading: 'Baixando a atualização {percent}%',
    installing: 'Instalando…',
    openNow: 'Abrir agora, atualizar depois',
  },
};
