// Brazilian Portuguese messages for the connection banner, the server rail and the
// network panel; pt-BR.ts mounts them as `connection`.

import type { Dictionary } from './types';

export const connectionPtBR: Dictionary['connection'] = {
  banner: {
    offline: 'Você está offline. O que você escrever será enviado quando voltar.',
    unreachable: 'Não foi possível alcançar {name}.',
    server_down: '{name} está fora do ar no momento.',
    lost: 'A conexão com {name} caiu.',
    connecting: 'Conectando a {name}…',
    retryIn: {
      one: 'Tentando de novo em {count} segundo.',
      other: 'Tentando de novo em {count} segundos.',
    },
    retrying: 'Tentando de novo…',
    retryNow: 'Tentar agora',
    reconnected: 'Reconectado',
    session: 'Sua sessão em {name} terminou.',
    signIn: 'Entrar de novo',
    incompatibleApp:
      '{name} precisa de uma versão mais nova do PartyCast. Atualize o app para conectar.',
    incompatibleServer:
      '{name} usa uma versão antiga do PartyCast. Peça para quem hospeda atualizar o servidor.',
    reconnect: 'Reconectar',
  },
  rail: {
    down: '{name}, sem conexão',
  },
  offline: 'Offline',
  details: 'Detalhes da conexão',
  queued: 'Aguardando a conexão',
  panel: {
    title: 'Conexão com {name}',
    close: 'Pronto',
    connectedFor: 'Conectado há {duration}',
    notConnected: 'Sem conexão',
    latency: 'Latência',
    now: 'Agora',
    average: 'Média',
    jitter: 'Jitter',
    milliseconds: '{value} ms',
    noValue: '—',
    sparkline: 'Idas e voltas no último minuto',
    noSamples: 'Nenhuma ida e volta medida ainda.',
    link: 'Conexão',
    reconnects: 'Reconexões',
    transport: 'Transporte',
    transportSecure: 'WebSocket com TLS',
    transportPlain: 'WebSocket, sem criptografia',
    server: 'Servidor',
    origin: 'Endereço',
    fingerprint: 'Impressão digital',
    protocol: 'Protocolo',
    protocolValue: 'v{version}',
    protocolRange: 'v{version} (servidor: v{min}–v{max})',
    softwareVersion: 'Versão do servidor',
    unknown: 'Desconhecida',
  },
  duration: {
    seconds: { one: '{count} segundo', other: '{count} segundos' },
    minutes: { one: '{count} minuto', other: '{count} minutos' },
    hours: { one: '{count} hora', other: '{count} horas' },
  },
};
