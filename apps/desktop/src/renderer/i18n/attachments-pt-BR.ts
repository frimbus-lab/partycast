// Mensagens em português do Brasil para arquivos enviados com mensagens (ADR 0025),
// montadas por pt-BR.ts como `attachments`.

import type { Dictionary } from './types';

export const attachmentsPtBR: Dictionary['attachments'] = {
  attach: 'Anexar arquivos',
  pending: 'Arquivos para enviar',
  remove: 'Remover {name}',
  retry: 'Tentar de novo {name}',
  waiting: 'Aguardando para enviar',
  uploading: 'Enviando, {percent}%',
  ready: 'Pronto para enviar',
  dropHere: 'Solte os arquivos para anexá-los',
  stillUploading: 'Espere os arquivos terminarem de subir e envie.',
  notUploaded: 'Remova os arquivos que não subiram, ou tente de novo, e envie.',
  problem: {
    tooLarge: 'Maior do que este servidor aceita ({limit}).',
    empty: 'Este arquivo está vazio.',
    tooMany: {
      one: 'Uma mensagem neste servidor leva no máximo {count} arquivo.',
      other: 'Uma mensagem neste servidor leva no máximo {count} arquivos.',
    },
    storageFull: 'O servidor não tem espaço para mais arquivos. Peça ao host para liberar espaço.',
    notAllowed: 'Este servidor não aceita arquivos. Peça ao host para ativá-los.',
    tooManyPending: 'Há arquivos demais esperando para ser enviados. Envie ou remova alguns antes.',
    network: 'Não foi possível alcançar o servidor. O envio continua quando a conexão voltar.',
    refused: 'O servidor não aceitou este arquivo. Tente de novo ou fale com o host.',
  },
  image: 'Imagem: {name}',
  open: 'Abrir {name}',
  close: 'Fechar',
  save: 'Salvar {name}',
  saveLabel: 'Salvar',
  saved: '{name} foi salvo.',
  saveFailed: 'Não foi possível salvar {name}: {reason}',
  announceAdded: {
    one: '{count} arquivo anexado.',
    other: '{count} arquivos anexados.',
  },
  announceUploaded: '{name} subiu.',
  announceFailed: '{name} não subiu.',
  announceRemoved: '{name} removido.',
  inMessage: {
    one: '{count} arquivo',
    other: '{count} arquivos',
  },
};
