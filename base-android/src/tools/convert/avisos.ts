/**
 * Fase C (C14, Luna): TODAS as frases pt-BR das telas do conversor: avisos do resultado (CodigoAviso), motivos e
 * dicas dos erros (CodigoErro) e textos fixos (diálogos, toasts). Puro: testado em tests/convert-telas.test.ts,
 * que prova que cada código tem frase (nenhum fica de fora).
 * Revisão de texto: Vera (pendente). Regra: frase curta, em voz ativa, sem jargão, sem repetir o nome do arquivo.
 */
import type { Aviso, CodigoAviso, CodigoErro } from '../../core/convert/contrato.ts';
import { ehConvertError, FRASES } from '../../core/convert/erros.ts';
import { estimarOcr } from '../../core/convert/progresso.ts';
import { FRASES_JUNTAR, TETO_JUNTAR_BYTES, TETO_JUNTAR_PAGINAS } from '../../core/convert/compor/juntar-tetos.ts';
import { textoDePlataforma } from '../../ui/plataforma.ts';

/** Os códigos de aviso do contrato (modelo.ts). A tela não aceita código fora desta lista. */
export const CODIGOS_AVISO: readonly CodigoAviso[] = [
  'TABELA_INCERTA', 'OCR_BAIXA_CONFIANCA', 'FONTE_TROCADA', 'IMAGEM_REDUZIDA', 'RECURSO_EXTERNO_IGNORADO',
  'CONTEUDO_NAO_SUPORTADO', 'DPI_REDUZIDO', 'SLIDE_SIMPLIFICADO', 'RESTRICAO_DO_AUTOR',
  'NOME_AJUSTADO', 'TABELA_VAZIA_IGNORADA', 'COLUNA_AMBIGUA',
];

type FraseAviso = (quantidade: number) => string;
const contagem = (n: number, um: string, varios: string) => (n === 1 ? um : varios.replace('{n}', String(n)));

/** Frase de cada aviso. `quantidade` escolhe singular ou plural. */
export const TEXTO_AVISO: Record<CodigoAviso, FraseAviso> = {
  TABELA_INCERTA: n => contagem(n, '1 tabela pode estar com as colunas diferentes do original. Confira o resultado.', '{n} tabelas podem estar com as colunas diferentes do original. Confira o resultado.'),
  OCR_BAIXA_CONFIANCA: n => contagem(n, '1 trecho de imagem foi lido com pouca certeza e pode ter erros.', '{n} trechos de imagens foram lidos com pouca certeza e podem ter erros.'),
  FONTE_TROCADA: n => contagem(n, '1 fonte não está no PC e foi trocada por uma parecida.', '{n} fontes não estão no PC e foram trocadas por parecidas.'),
  IMAGEM_REDUZIDA: n => contagem(n, '1 imagem foi reduzida para caber no arquivo.', '{n} imagens foram reduzidas para caber no arquivo.'),
  RECURSO_EXTERNO_IGNORADO: n => contagem(n, '1 link ou item externo foi ignorado. O app não acessa a internet.', '{n} links ou itens externos foram ignorados. O app não acessa a internet.'),
  CONTEUDO_NAO_SUPORTADO: n => contagem(n, '1 elemento não tem equivalente no formato escolhido e ficou de fora.', '{n} elementos não têm equivalente no formato escolhido e ficaram de fora.'),
  DPI_REDUZIDO: n => contagem(n, '1 página foi gravada com resolução menor para caber no limite.', '{n} páginas foram gravadas com resolução menor para caber no limite.'),
  SLIDE_SIMPLIFICADO: n => contagem(n, '1 slide foi simplificado: podem faltar animações e alguns detalhes.', '{n} slides foram simplificados: podem faltar animações e alguns detalhes.'),
  NOME_AJUSTADO: n => contagem(n, '1 aba recebeu outro nome para caber no arquivo.', '{n} abas receberam outro nome para caber no arquivo.'),
  TABELA_VAZIA_IGNORADA: n => contagem(n, '1 tabela sem texto foi ignorada.', '{n} tabelas sem texto foram ignoradas.'),
  COLUNA_AMBIGUA: n => contagem(n, '1 coluna tem números que podem ser lidos de duas formas (1.234 pode ser 1234 ou 1,234). Ela ficou como texto.', '{n} colunas têm números que podem ser lidos de duas formas. Elas ficaram como texto.'),
  RESTRICAO_DO_AUTOR: () =>'O autor deste PDF restringiu a cópia ou a edição. Essas restrições não passam para o arquivo convertido.',
};

/** Frase de um aviso do resultado. Quantidade 0 ou inválida conta como 1. */
export function fraseDoAviso(a: Aviso): string {
  const q = Number.isFinite(a.quantidade) && a.quantidade >= 1 ? Math.floor(a.quantidade) : 1;
  const frase = TEXTO_AVISO[a.codigo];
  return frase ? frase(q) : 'Parte do arquivo ficou de fora da conversão.';
}

/** Dica de uma linha para cada erro. Os motivos vêm de ConvertError (FRASES em erros.ts), não daqui. */
export const DICA_DO_ERRO: Record<CodigoErro, string> = {
  CANCELADO: 'Nada foi gravado.',
  GRANDE_DEMAIS: 'Tente com um arquivo menor.',
  EXPANDE_DEMAIS: 'Tente com um arquivo mais simples.',
  PAGINAS_DEMAIS: 'Escolha um intervalo de páginas menor.',
  PROTEGIDO: 'Remova a senha do arquivo e tente de novo.',
  SENHA_INCORRETA: 'Digite a senha de novo.',
  INVALIDO: 'Confira se o arquivo não está danificado.',
  NAO_SUPORTADO: 'Escolha outro formato.',
  SEM_MEMORIA: 'Feche outros apps ou escolha menos páginas.',
  SEM_RESPOSTA: 'Tente de novo com menos páginas.',
  GRAVACAO: 'Libere espaço no PC e tente de novo.',
  OCUPADO: 'Espere a conversão atual terminar.',
  INTERNO: 'Tente de novo. Se continuar, escolha outro arquivo.',
};
export const CODIGOS_ERRO = Object.keys(DICA_DO_ERRO) as CodigoErro[];

/** GRAVACAO durante o cancelamento: o núcleo não apagou os arquivos já gerados. A frase de erro (do núcleo) já diz isso. */
export const DICA_GRAVACAO_AO_CANCELAR = 'Apague os arquivos convertidos da pasta Convertidos antes de converter de novo.';

/** Dica da tela de erro. Juntar tem dica própria para os tetos; cancelar com GRAVACAO tem a sua (não "libere espaço"). */
export function dicaDoErroNaTela(codigo: CodigoErro, opcoes: { juntar: boolean; aoCancelar: boolean }): string {
  if (opcoes.aoCancelar && codigo === 'GRAVACAO') return DICA_GRAVACAO_AO_CANCELAR;
  if (opcoes.juntar && (codigo === 'PAGINAS_DEMAIS' || codigo === 'GRANDE_DEMAIS')) return DICA_JUNTAR;
  return DICA_DO_ERRO[codigo];
}

/** Dica dos tetos do Juntar (frases do núcleo em compor/juntar-tetos.ts): a dica de intervalo de páginas não serve aqui. */
export const DICA_JUNTAR = 'Junte menos arquivos ou converta cada um em PDF separado.';

/** Frase de um erro para a tela: a do ConvertError (já em pt-BR, sem texto do documento) ou a genérica. */
export function fraseDoErro(e: unknown): string {
  return ehConvertError(e) ? e.message : FRASES.INTERNO;
}

/** Título do estado de erro no resultado. */
export const TITULO_ERRO = 'A conversão não terminou';
/** Motivo de recusa de um arquivo escolhido (fica na linha dele). */
export const MOTIVO_RECUSA = {
  formato: 'Formato não aceito',
  tamanho: textoDePlataforma('Arquivo grande demais para este aparelho', 'Arquivo grande demais para este PC'),
} as const;

/** Tempo do OCR em pt-BR: "menos de 1 minuto" ou "cerca de N minutos" (estimativa do núcleo, ~12 s por página). */
export function tempoDoOcr(paginas: number): string {
  const min = Math.ceil(estimarOcr(paginas).segundos / 60);
  return min <= 1 ? 'menos de 1 minuto' : `cerca de ${min} minutos`;
}

/** Aviso fixo dos tetos do Juntar, mostrado ANTES de começar (os números vêm do núcleo: compor/juntar-tetos.ts). */
export const AVISO_TETOS_JUNTAR = `Juntar aceita até ${Math.round(TETO_JUNTAR_BYTES / (1024 * 1024))} MB no total e ${TETO_JUNTAR_PAGINAS.toLocaleString('pt-BR').replace(/\./g, ' ')} páginas no PDF final.`;

/** Frase quando a soma dos arquivos já passa do teto de bytes do Juntar (o botão fica desligado). */
export const FRASE_JUNTAR_ESTOURA = FRASES_JUNTAR.bytes;

/** Frase de cancelado: sem PDF gravado, nada ficou; com PDF pronto, ele continua na lista (P-1 do Vigia). */
export function fraseDoCancelado(pdfsFicaram: boolean): string {
  return pdfsFicaram ? TEXTOS.canceladoComPdf : TEXTOS.cancelado;
}

/** Textos fixos das telas. */
export const TEXTOS = {
  escolherPdf: 'Escolher um PDF',
  escolherPdfDica: textoDePlataforma('Do aparelho ou dos recentes', 'Do PC ou dos recentes'),
  escolherArquivos: 'Escolher arquivos',
  escolherArquivosDica: 'Um ou vários, de qualquer formato aceito',
  tudoNoAparelho: 'Tudo é convertido no PC, sem internet.',
  lendoArquivo: 'Lendo o arquivo…',
  lendoArquivos: 'Lendo os arquivos…',
  escaneado: 'Este PDF parece escaneado: a leitura de imagens já vem ligada.',
  semOcrEscaneado: 'Sem a leitura de imagens, o arquivo sai com as páginas como figuras.',
  ocrIndisponivel: 'A leitura de imagens não está disponível neste PC.',
  ocrLimite: 'A leitura de imagens funciona com até 100 páginas por vez. Escolha um intervalo menor.',
  ocrDica: 'Para PDF escaneado ou foto de documento. Reconhece textos em português e em inglês. Demora mais.',
  ocrTitulo: 'Ler texto de imagens (OCR)',
  ocrConfirmarTitulo: (n: number) => `Ler ${n} páginas com OCR?`,
  ocrEstimativa: (n: number) => `Reconhecer o texto de ${n} páginas pode levar ${tempoDoOcr(n)}.`,
  ocrConfirmarTexto: 'Tudo acontece no PC, sem internet.',
  sairSemConverter: 'Cancelar',
  erroAbrirPdf: 'Não foi possível ler este PDF. O arquivo pode estar danificado.',
  erroSeletor: 'Não foi possível abrir os arquivos escolhidos.',
  nenhumConvertivel: 'Nenhum dos arquivos pode ser convertido.',
  mantenhaTela: textoDePlataforma('Mantenha a tela ligada até terminar. Se o aparelho apagar a tela, a conversão pode parar.', 'Mantenha o PC ligado até terminar. Se ele entrar em suspensão, a conversão pode parar.'),
  cancelarTitulo: 'Cancelar a conversão?',
  cancelarTexto: 'O que já foi feito será descartado.',
  cancelarTextoComPdf: 'Os PDFs que já estiverem prontos continuam salvos na lista; o resto será descartado.',
  continuar: 'Continuar convertendo',
  confirmarCancelar: 'Cancelar conversão',
  cancelando: 'Cancelando…',
  cancelado: `Conversão cancelada. ${DICA_DO_ERRO.CANCELADO}`,
  canceladoComPdf: 'Conversão cancelada. Os PDFs que já estavam prontos ficaram salvos na lista de arquivos; o resto foi descartado.',
  concluida: 'Conversão concluída',
  ressalvas: 'Convertido com avisos',
  abrirFalhou: 'Não foi possível abrir o arquivo.',
  semAplicativo: textoDePlataforma('Nenhum aplicativo instalado abre este tipo de arquivo.', 'Nenhum programa instalado abre este tipo de arquivo.'),
  /** Só com um arquivo: esse caso tem o botão Compartilhar na tela (só no Android; no PC o botão não aparece). */
  semAplicativoCompartilhar: textoDePlataforma('Nenhum aplicativo instalado abre este tipo de arquivo. Use Compartilhar.', 'Nenhum programa instalado abre este tipo de arquivo.'),
  compartilharFalhou: 'Não foi possível compartilhar o arquivo.',
  // PC: ações do arquivo convertido salvo pelo app (Abrir e Mostrar na pasta). Sem o id, o arquivo ainda não foi salvo.
  naoSalvo: 'Este arquivo ainda não foi salvo. Se você cancelou a janela Salvar como, converta de novo.',
  mostrarFalhou: 'Não foi possível mostrar o arquivo na pasta.',
  umPorVez: textoDePlataforma('Clique em um arquivo para abri-lo.', 'Os arquivos ficam na pasta que você escolheu na janela Salvar como.'),
  salvoEm: 'Salvo em',
  preparando: 'Preparando…',
  tentarDeNovo: 'Tentar de novo',
  escolherOutro: 'Escolher outro arquivo',
  converterOutro: 'Converter outro arquivo',
  etapaConcluida: 'Conversão concluída',
  formatosAceitos: 'Formatos aceitos',
  comoGerar: 'Como converter',
  umPdfPorArquivo: 'Um PDF por arquivo',
  juntarEmUmPdf: 'Juntar em um PDF',
  comoConverter: 'Como converter',
  paginas: 'Páginas',
  paginasDica: 'Deixe vazio para todas. Ex.: 1-3, 5, 8-',
  paginasTodas: 'Todas',
} as const;
