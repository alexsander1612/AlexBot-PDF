/**
 * Fase C (C01, Bento): CONTRATOS da conversão. CONGELADOS na onda 0 (mudança só com aviso no canal).
 *
 *   Leitor   (worker)  bytes ──► DocModel                         leitores/<formato>.ts
 *   Escritor (worker)  DocModel ──► pedaços (Saida, em fluxo)     escritores/<formato>.ts
 *   FonteDePaginas (janela)  PDF/SVG/HEIC ──► PaginaCrua, uma por vez   pdf/extrair.ts ...
 *   Analisador (worker)  PaginaCrua[] ──► Conteudo                analise/index.ts
 *   Gravador (janela)  pedaços ──► arquivo (appendWrite nativo)   saida.ts + core/files
 *
 * Como registrar um leitor/escritor novo: UMA linha na tabela de registro.ts. Nada mais deste pacote é editado.
 *
 * Regras de quem implementa (valem para todo arquivo de src/core/convert/**):
 *  - imports relativos COM `.ts`; tipos sempre com `import type` (os testes rodam no node, que só apaga tipos);
 *    sem `enum`, sem `namespace`, sem propriedade declarada no parâmetro do construtor;
 *  - sem DOM, sem innerHTML, sem DOMParser, sem eval, sem new Function, sem rede;
 *  - erro nosso = ConvertError(codigo, frase em pt-BR); nunca devolver o texto de um erro de biblioteca;
 *  - chamar `ctx.conferir()` a cada página, entrada de ZIP ou 2 000 linhas, e `await ctx.ceder()` nos mesmos pontos
 *    quando o laço for longo (é o que deixa o cancelamento chegar ao worker).
 */
import type { Limites } from './limites.ts';
import type { Aviso, CodigoAviso, Conteudo, DocModel, Forma, IdImagem, ImagemDoc, ImagemPosta } from './modelo.ts';
import type { CodigoErro } from './erros.ts';

export type * from './modelo.ts';
export type { CodigoErro, ErroSerial } from './erros.ts';
export { ConvertError, ehConvertError, foiCancelado, paraConvertError } from './erros.ts';

// ───────── formatos ─────────
export type FormatoEntrada = 'pdf' | 'docx' | 'doc' | 'odt' | 'rtf' | 'txt' | 'md' | 'xlsx' | 'xls' | 'ods' | 'csv' | 'pptx' | 'odp'
  | 'jpg' | 'png' | 'webp' | 'gif' | 'bmp' | 'tiff' | 'heic' | 'svg' | 'html' | 'epub';
export type FormatoSaida = 'pdf' | 'docx' | 'odt' | 'rtf' | 'txt' | 'xlsx' | 'xls' | 'ods' | 'csv' | 'pptx' | 'odp'
  | 'jpg' | 'png' | 'webp' | 'tiff' | 'html' | 'epub' | 'md';

// ───────── progresso ─────────
/** 0 Lendo · 1 Entendendo (análise ou OCR) · 2 Montando · 3 Gravando. As mesmas 4 etapas do protótipo. */
export type Etapa = 0 | 1 | 2 | 3;
export type Unidade = 'pagina' | 'arquivo' | 'byte';
export interface Progresso {
  /** Posição na fila, base 1. */
  arquivo: number; arquivos: number;
  etapa: Etapa; feito: number; total: number; unidade: Unidade;
  /** 0..1 do trabalho inteiro; NUNCA diminui; só chega a 1 no fim. */
  fracao: number;
  /** A etapa 1 está reconhecendo texto (OCR). */
  ocr: boolean;
}

// ───────── opções, pedido, resultado ─────────
export interface OpcoesEntrada {
  /** Senha do PDF: usada na hora, nunca guardada. */
  senha?: string;
  /** Índices das páginas, BASE 0, em ordem. Ausente = todas. */
  paginas?: number[];
  ocr?: 'auto' | 'sempre' | 'nunca';
  ocrPreciso?: boolean;
}
export interface OpcoesSaida {
  modoWord?: 'editavel' | 'identico';
  /** Imagens: resolução e qualidade (0..1) do JPEG/WEBP. */
  dpi?: 72 | 150 | 300; qualidade?: number;
  separadorCsv?: ';' | ',';
  /** PDF → planilha: incluir o texto que está fora das tabelas. */
  textoForaDasTabelas?: boolean;
}
export interface Pedido {
  /** `bytes` (seletor do sistema) ou `uri` (lista do app). */
  entradas: { nome: string; bytes?: Uint8Array; uri?: string }[];
  para: FormatoSaida;
  entrada?: OpcoesEntrada; saida?: OpcoesSaida;
  /** Vários arquivos → um PDF só. */
  juntar?: boolean;
}
export interface ArquivoGerado { caminho: string; nome: string; tamanho: number; mime: string }
export interface Resultado { arquivos: ArquivoGerado[]; avisos: Aviso[]; paginas: number; duracaoMs: number }

// ───────── contexto, leitor, escritor (WORKER) ─────────
export interface Ctx {
  limites: Limites;
  /** Nome do arquivo de entrada sem a extensão (para o escritor compor o nome de saída). */
  nomeBase: string;
  /** Lança ConvertError('CANCELADO') se cancelaram. Barato: pode chamar em laço. */
  conferir(): void;
  /** Cede a vez ao laço de eventos (no máximo a cada 50 ms) e confere o cancelamento. Use em laços longos. */
  ceder(): Promise<void>;
  /** Avanço da etapa atual (a etapa é do orquestrador: leitor = 0, análise = 1, escritor = 2). */
  progresso(feito: number, total: number): void;
  /** Soma 1 ao aviso (por página, se informada). */
  aviso(codigo: CodigoAviso, pagina?: number): void;
  /** Guarda uma imagem no modelo: confere tetos pelo cabeçalho, remove metadados, deduplica (id = hash). */
  imagem(bytes: Uint8Array, dica?: string): Promise<ImagemDoc>;
  /** Bytes de uma fonte do app. Só nomes de arquivo simples de `fonts/` (ex.: 'Carlito-Regular.ttf'). */
  fonte(arquivo: string): Promise<Uint8Array>;
  /** O escritor informa quantas páginas produziu (vai para Resultado.paginas). */
  paginas(n: number): void;
  /** (C07, aditivo) O escritor chama ao começar a gravar os bytes finais: etapa 3 'Gravando'. Opcional: sem a chamada, a etapa fica 'Montando' até o fim. */
  gravando?(): void;
}
export interface Leitor {
  formato: FormatoEntrada;
  /** Assinatura (bytes mágicos) + extensão. `inicio` tem até 4 096 bytes do arquivo. */
  reconhece(inicio: Uint8Array, nome: string): boolean;
  ler(bytes: Uint8Array, opcoes: OpcoesEntrada, ctx: Ctx): Promise<DocModel>;
}
/** Gravação em fluxo. O nome é só o nome do arquivo (sem pasta); a pasta e a limpeza do nome são do nativo. */
export interface ArquivoSaida { escrever(pedaco: Uint8Array): Promise<void>; fechar(): Promise<void> }
export interface Saida { arquivo(nome: string, mime: string): ArquivoSaida }
export interface Escritor {
  formato: FormatoSaida;
  /** Formas que aceita, em ordem de preferência. O orquestrador adapta (adaptar.ts) se o modelo vier em outra. */
  aceita: Forma[];
  escrever(doc: DocModel, opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void>;
}

// ───────── página crua (JANELA → worker) ─────────
/**
 * Coordenadas em pontos, origem no canto superior ESQUERDO da página já com a rotação aplicada, y para baixo
 * (o mesmo sistema de `PaginaFixa`). x, y = canto superior esquerdo da caixa do item.
 */
export interface ItemTexto { texto: string; x: number; y: number; largura: number; altura: number; tamanho: number; fonte: string; negrito: boolean; italico: boolean; rotacao: number; confianca?: number; /** y da linha de base, se conhecida. */ base?: number }
export interface Traco { x1: number; y1: number; x2: number; y2: number }
export interface LinkPosto { x: number; y: number; largura: number; altura: number; url: string }
export interface PaginaCrua {
  /** Índice da página no arquivo, BASE 0. */
  indice: number; largura: number; altura: number;
  itens: ItemTexto[]; tracos: Traco[]; imagens: ImagemPosta[];
  /** Imagem da página (sem o texto ou inteira, conforme o `ModoPagina` pedido). */
  fundo?: IdImagem;
  links?: LinkPosto[];
  etiquetas?: unknown;
}

/** O que a janela precisa tirar de cada página. */
export type ModoPagina = 'texto' | 'sem-texto' | 'inteira';
export interface PedidoPagina { modo: ModoPagina; dpi: number }
/** Uma página pronta para ir ao worker: `imagens` traz os bytes de tudo o que `crua` cita por id. */
export interface PaginaExtraida { crua: PaginaCrua; imagens: ImagemDoc[] }

export interface CtxJanela {
  limites: Limites;
  sinal: AbortSignal;
  conferir(): void;
  /** Sinal de vida para o vigia (chame durante trabalho longo que não tem avanço para mostrar). */
  vivo(): void;
  aviso(codigo: CodigoAviso, pagina?: number): void;
}
export interface PaginasAbertas {
  paginas: number;
  extrair(indice: number, pedido: PedidoPagina, ctx: CtxJanela): Promise<PaginaExtraida>;
  fechar(): Promise<void>;
}
/** Leitor que roda na JANELA e entrega páginas (PDF pelo pdf.js; SVG; HEIC). */
export interface FonteDePaginas {
  formato: FormatoEntrada;
  abrir(bytes: Uint8Array, opcoes: OpcoesEntrada, ctx: CtxJanela): Promise<PaginasAbertas>;
}
/**
 * OCR ligado ao orquestrador (JANELA). PROVISÓRIO até o C10: a Íris pode pedir ajuste de assinatura.
 * `precisa` decide por página; `reconhecer` devolve a página com os itens de texto do OCR.
 */
export interface EtapaOcr {
  precisa(extraida: PaginaExtraida, opcoes: OpcoesEntrada): boolean;
  reconhecer(fonte: PaginasAbertas, extraida: PaginaExtraida, opcoes: OpcoesEntrada, ctx: CtxJanela): Promise<PaginaExtraida>;
  encerrar(): Promise<void>;
}
/** Análise de estrutura (WORKER, C04): páginas cruas → conteúdo na forma pedida. */
export interface Analisador {
  /** `imagens` (opcional, aditivo): as imagens que chegaram com as páginas, por id. */
  analisar(paginas: PaginaCrua[], forma: Forma, opcoes: OpcoesSaida, ctx: Ctx, imagens?: ReadonlyMap<IdImagem, ImagemDoc>): Promise<Conteudo>;
}

// ───────── gravação (JANELA) ─────────
export interface GravacaoAberta {
  /** Pedaços de qualquer tamanho; a implementação junta em blocos de 3 MB para o appendWrite. */
  escrever(pedaco: Uint8Array): Promise<void>;
  /** Fecha e torna o arquivo definitivo (commitWrite). */
  concluir(): Promise<ArquivoGerado>;
  /** Desiste e apaga o temporário (abortWrite). Nunca lança. */
  abortar(): Promise<void>;
}
export interface Gravador {
  /** `grupo`: subpasta do trabalho quando a saída tem vários arquivos (Convertidos/<grupo>/). */
  abrir(o: { nome: string; mime: string; grupo?: string }): Promise<GravacaoAberta>;
  /** Apaga arquivos já concluídos deste trabalho (cancelamento ou falha no meio da fila). Opcional.
   *  Rejeita (GRAVACAO) se algum arquivo NÃO pôde ser apagado: quem chama não pode dizer "descartado" nesse caso. */
  descartar?(arquivos: ArquivoGerado[]): Promise<void>;
}

// ───────── mensagens do worker ─────────
/** Janela → worker. Um trabalho por vez; `id` casa pedido e respostas. */
export type ParaWorker =
  /** Com `bytes`: o worker lê com o Leitor de `de`. Sem `bytes`: as páginas cruas virão por mensagens 'pagina'.
   *  (C-revisão, aditivo) Com `partes`: PDFs já convertidos, em ordem; o worker junta (compor/juntar.ts) e grava `nome`. */
  | { t: 'iniciar'; id: number; de: FormatoEntrada; para: FormatoSaida; nome: string; entrada: OpcoesEntrada; saida: OpcoesSaida; bytes?: Uint8Array; forma?: Forma; totalPaginas?: number; partes?: Uint8Array[] }
  | { t: 'pagina'; id: number; pagina: PaginaCrua; imagens: ImagemDoc[] }
  | { t: 'paginas-fim'; id: number }
  /** Confirma um 'abrir' | 'pedaco' | 'fechar' (contrapressão: o worker espera antes de mandar o próximo). */
  | { t: 'ok'; id: number; seq: number; erro?: ErroNoFio }
  | { t: 'cancelar'; id: number };
/** Worker → janela. Toda mensagem conta como sinal de vida. */
export type DoWorker =
  | { t: 'pronto' }
  | { t: 'vivo'; id: number }
  | { t: 'progresso'; id: number; etapa: Etapa; feito: number; total: number; unidade: Unidade }
  | { t: 'recebida'; id: number; indice: number }
  | { t: 'abrir'; id: number; seq: number; arquivo: number; nome: string; mime: string }
  | { t: 'pedaco'; id: number; seq: number; arquivo: number; bytes: Uint8Array }
  | { t: 'fechar'; id: number; seq: number; arquivo: number }
  | { t: 'fim'; id: number; avisos: Aviso[]; paginas: number }
  | { t: 'erro'; id: number; erro: ErroNoFio };
export interface ErroNoFio { codigo: CodigoErro; mensagem: string }

// ───────── utilitários do contrato ─────────
/** Só http, https e mailto passam (mesma regra de src/core/pdf/links.ts). O resto vira texto: devolve undefined. */
export function linkSeguro(url: string | undefined | null): string | undefined {
  if (typeof url !== 'string') return undefined;
  const u = url.trim();
  if (u.length === 0 || u.length > 2048 || /[\u0000- \u007f]/.test(u)) return undefined;
  return /^(https?:\/\/[^/]|mailto:[^@\s]+@[^@\s]+)/i.test(u) ? u : undefined;
}
