// Mensagens em português da janela segura da frase de recuperação (ADR 0033).

import type { Dictionary } from './types';

export const phrasePtBR: Pick<Dictionary, 'phrase'> = {
  phrase: {
    title: 'Frase de recuperação',
    cancel: 'Cancelar',
    close: 'Fechar',
    back: 'Voltar',
    intro: {
      heading: 'Sua frase de recuperação',
      what: 'Doze palavras, escritas em papel, trazem você de volta a todos os servidores dos quais faz parte se um dia perder todos os seus dispositivos.',
      paper:
        'Escreva-as em papel e guarde-o em um lugar seguro. Não as fotografe, não as salve em arquivo e não as envie a ninguém: quem tiver estas palavras pode se passar por você.',
      once: 'O PartyCast mostra as palavras uma vez e nunca as guarda. Se perder o papel, crie uma nova frase.',
      wallet:
        'Isto não é uma carteira de criptomoedas. Nunca digite estas palavras em uma carteira ou em um site.',
      replacing:
        'Você já tem uma frase. A nova a substitui: na hora, se você digitar a frase atual; senão, depois de sete dias em cada servidor.',
      show: 'Mostrar minhas palavras',
      current: 'Tenho minha frase atual',
    },
    words: {
      heading: 'Anote estas palavras, na ordem',
      hint: 'Elas não serão mostradas de novo. Nada é copiado: escreva cada palavra à mão.',
      word: 'Palavra {number}',
      written: 'Já anotei',
    },
    confirm: {
      heading: 'Confira o que você anotou',
      hint: 'Digite estas palavras do seu papel. As quatro primeiras letras bastam.',
      wrong: 'Uma destas palavras não é a que foi mostrada. Confira o papel e tente de novo.',
      submit: 'Conferir',
      again: 'Mostrar as palavras de novo',
    },
    enter: {
      recoverHeading: 'Recuperar com sua frase',
      recoverHint:
        'Digite suas doze palavras, na ordem. As quatro primeiras letras de cada uma bastam.',
      checkHeading: 'Conferir sua frase',
      checkHint:
        'Digite as palavras do seu papel. Nada é enviado e nada muda; você só descobre se as copiou certo.',
      currentHeading: 'Digite sua frase atual',
      currentHint: 'Com a frase atual, a nova a substitui na hora em todos os servidores.',
      address: 'Endereço ou link de convite de um dos seus servidores',
      addressHint:
        'Por exemplo amigos.example.com. O PartyCast encontra seus outros servidores a partir dele.',
      signOut: 'Desconectar meus outros dispositivos',
      signOutHint:
        'Recomendado se você os perdeu ou se outra pessoa pode estar com eles. Eles param de funcionar em todos os servidores.',
      recover: 'Recuperar',
      check: 'Conferir',
      continue: 'Continuar',
      unknownWord: 'A palavra {number} não é uma das palavras da frase.',
      badChecksum: 'Uma das palavras está errada. Confira cada palavra com o seu papel.',
      notCurrent: 'Estas palavras não são a sua frase atual. Confira o seu papel.',
      badAddress:
        'Não dá para chegar a esse endereço assim. Digite um endereço como amigos.example.com ou cole um link de convite.',
      declined: 'Você não se conectou a esse servidor. Nada foi enviado.',
      unreachable:
        'Esse servidor não responde. Confira o endereço ou tente outro dos seus servidores.',
      pinConflict:
        'Este dispositivo conhece outro servidor nesse endereço. Tente outro dos seus servidores.',
    },
    working: 'Trabalhando…',
    recovered: {
      heading: 'Seus servidores',
      recovered: 'Recuperado',
      notMember: 'Esta frase não pertence a um membro daqui.',
      keyInUse: 'Este computador já entrou separadamente.',
      banned: 'Você foi banido deste servidor.',
      unreachable: 'Não responde agora.',
      tooOld: 'Usa um PartyCast antigo. Peça a quem o hospeda para atualizá-lo.',
      pinConflict: 'Este dispositivo conhece outro servidor neste endereço.',
      failed: 'Não foi possível recuperar aqui.',
      retry: 'Tentar de novo',
      continue: 'Continuar',
    },
    offer: {
      heading: 'Crie uma nova frase agora',
      why: 'Para recuperar, você revelou a chave da sua frase a estes servidores. Servidores que trocassem informações poderiam saber que era você em cada um deles.',
      fix: 'Uma nova frase resolve isso: ela substitui a antiga na hora em cada servidor, porque você tem a antiga. Depois você pode jogar o papel antigo fora.',
      make: 'Criar uma nova frase',
      later: 'Agora não',
    },
    checked: {
      matches: 'Estas palavras são a sua frase de recuperação.',
      doesNotMatch: 'Estas palavras não são a sua frase de recuperação. Nada foi alterado.',
      noRecoveryKey:
        'Este dispositivo ainda não conhece sua frase. Ela foi criada em outro dispositivo, e este ainda não soube dela. Tente mais tarde ou confira no dispositivo onde a criou.',
    },
    done: {
      heading: 'Sua frase está pronta',
      replaced: 'Sua frase antiga deixou de valer onde foi substituída.',
      set: 'Valendo',
      waits: 'Começa a valer em sete dias, ou antes se outro dispositivo seu aprovar.',
      queued: 'Não responde agora; o PartyCast vai tentar de novo.',
      unsupported: 'Usa um PartyCast antigo, que não guarda frases.',
      failed: 'Não foi possível registrá-la aqui.',
      none: 'Você ainda não entrou em nenhum servidor. A frase é registrada em cada servidor em que você entrar.',
      finish: 'Concluir',
    },
    abandoned:
      'Nada foi registrado. As palavras que você anotou não são a sua frase: pode jogar esse papel fora.',
  },
};
