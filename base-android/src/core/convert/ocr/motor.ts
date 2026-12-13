/**
 * Motor do OCR 100% local (C03, Íris). Roda na JANELA e conversa com o worker do tesseract.js 7.
 *
 * O que este arquivo garante:
 *  - o worker só nasce com as opções obrigatórias de `opcoes.ts` (tudo local; conferidas de novo antes de criar);
 *  - o `recognize` só recebe PNG/JPEG conferidos pelos bytes: nunca texto (viraria `fetch`), nunca BMP;
 *  - tempo-limite nosso na inicialização e em cada página: quem estoura é ENCERRADO (`terminate`), não esperado;
 *  - cancelar encerra o worker na hora (a página em andamento não termina de ser reconhecida);
 *  - um reconhecimento por vez, worker reaproveitado entre páginas e trocado a cada N páginas (o heap do wasm só cresce);
 *  - mensagens de erro em pt-BR (`ErroOcr`); o texto técnico da biblioteca fica só em `detalhe`.
 *
 * Só OCR de página de PDF que já existe. Câmera/escaneamento continuam fora do projeto (D55).
 */
import { ErroOcr, comoErroOcr } from './erros.ts';
import { conferirDimensoes, lerCabecalho } from './imagem.ts';
import { montarOpcoes, type ChamadaCreateWorker, type MensagemTesseract } from './opcoes.ts';
import { deTesseract, type PaginaOcr, type PaginaTess } from './paraItens.ts';
import { LIMITES_OCR, comLimite, limiteDaPagina } from './tempo.ts';

/** O que o OCR aceita. NÃO existe `string` aqui de propósito (parecer do Elo, E-C6). Blob só de PNG ou JPEG. */
export type ImagemOcr = ImageData | HTMLCanvasElement | OffscreenCanvas | Blob;

export interface ProgressoOcr {
  /** 'preparando' = carregando núcleo e idiomas (só na primeira página ou depois de trocar o worker). */
  fase: 'preparando' | 'reconhecendo';
  /** 0 a 1 dentro da fase; nunca anda para trás. */
  fracao: number;
}

export interface OpcoesDaPagina {
  /** Resolução em que a página foi rasterizada (150, 200 ou 300). Entra no cálculo do tamanho da letra e vai para o tesseract. */
  dpi: number;
  progresso?: (p: ProgressoOcr) => void;
  /** Cancelamento: ao abortar, o worker é encerrado e a promessa rejeita com ErroOcr('CANCELADO'). */
  sinal?: AbortSignal;
  /** Tempo-limite desta página (ms). Padrão: proporcional ao tamanho da imagem (`limiteDaPagina`). */
  limiteMs?: number;
  /** Corrige inclinação PEQUENA (não endireita página deitada a 90°). Custa uma passada a mais. Padrão: false. */
  endireitar?: boolean;
}

export interface MotorOcr {
  /** Carrega núcleo e idiomas antes da primeira página (opcional: `reconhecer` faz isso sozinho). */
  preparar(opcoes?: Pick<OpcoesDaPagina, 'progresso' | 'sinal'>): Promise<void>;
  /** Reconhece UMA página. Chamadas simultâneas entram em fila. */
  reconhecer(imagem: ImagemOcr, opcoes: OpcoesDaPagina): Promise<PaginaOcr>;
  /** Encerra o worker e libera a memória. Pode ser chamado a qualquer momento, mais de uma vez. */
  encerrar(): void;
  /** Há um worker vivo agora. */
  readonly ativo: boolean;
  /** Páginas reconhecidas desde a criação do motor. */
  readonly paginas: number;
}

/* ───────── o mínimo que usamos do tesseract.js (permite testar no node com uma biblioteca de mentira) ───────── */
export interface WorkerTesseract {
  recognize(imagem: Blob, opcoes: Record<string, unknown>, saida: Record<string, boolean>): Promise<{ data: PaginaTess }>;
  terminate(): Promise<unknown>;
}
export interface BibliotecaTesseract {
  createWorker(idiomas: string[], oem: number, opcoes: ChamadaCreateWorker['opcoes']): Promise<WorkerTesseract>;
}
interface WorkerCru { terminate(): void }
type ConstrutorDeWorker = new (...args: never[]) => WorkerCru;

export interface AmbienteOcr {
  /** Endereço do app (document.baseURI). */
  base: string;
  carregar(): Promise<BibliotecaTesseract>;
  /** Onde mora o construtor `Worker` (globalThis). Usado para alcançar o worker que o `createWorker` cria. */
  escopo: { Worker?: unknown };
  limites?: Partial<Pick<typeof LIMITES_OCR, 'inicializacaoMs' | 'reciclarAposPaginas'>>;
}

function ambientePadrao(): AmbienteOcr {
  return {
    base: document.baseURI,
    carregar: async () => (await import('tesseract.js/dist/tesseract.esm.min.js')).default as BibliotecaTesseract,
    escopo: globalThis as { Worker?: unknown },
  };
}

/**
 * Roda `criar` (síncrono até o primeiro await) guardando o Worker que nascer lá dentro.
 * Motivo: o `createWorker` do tesseract.js só entrega o worker quando a carga termina; se a carga do idioma falhar,
 * a promessa nunca resolve (E-C2) e o worker ficaria vivo, sem dono, segurando memória. Com a referência, encerramos.
 * A troca do construtor dura só a chamada síncrona e é desfeita no `finally`.
 */
export function capturarWorker<T>(escopo: { Worker?: unknown }, criar: () => T): { valor: T; worker: WorkerCru | null } {
  const Original = escopo.Worker as ConstrutorDeWorker | undefined;
  if (typeof Original !== 'function') return { valor: criar(), worker: null };
  let capturado: WorkerCru | null = null;
  class Espia extends Original {
    constructor(...args: never[]) { super(...args); capturado = this; }
  }
  escopo.Worker = Espia;
  try { return { valor: criar(), worker: capturado }; }
  finally { escopo.Worker = Original; }
}

const PESOS_DA_PREPARACAO: Record<string, [number, number]> = {
  'loading tesseract core': [0, 0.4],
  'initializing tesseract': [0.4, 0.5],
  'loading language traineddata': [0.5, 0.85],
  'initializing api': [0.85, 1],
};

async function comoPng(imagem: ImagemOcr): Promise<{ blob: Blob; largura: number; altura: number }> {
  if (typeof imagem === 'string' || imagem === null || typeof imagem !== 'object') throw new ErroOcr('INVALIDO', undefined, 'o OCR não aceita texto nem endereço como imagem');
  if (typeof Blob !== 'undefined' && imagem instanceof Blob) {
    const inicio = new Uint8Array(await imagem.slice(0, 262_144).arrayBuffer());
    const cab = lerCabecalho(inicio);
    return { blob: imagem, largura: cab.largura, altura: cab.altura };
  }
  const tela = imagem as { width: number; height: number; data?: unknown; convertToBlob?: unknown; toBlob?: unknown };
  conferirDimensoes(tela.width, tela.height);
  let fonte: OffscreenCanvas | HTMLCanvasElement;
  let nossa = false;
  if (tela.data instanceof Uint8ClampedArray) {
    const semContexto = () => new ErroOcr('SEM_MEMORIA', undefined, 'sem contexto 2d para preparar a página');
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(tela.width, tela.height);
      const ctx = c.getContext('2d');
      if (!ctx) throw semContexto();
      ctx.putImageData(imagem as ImageData, 0, 0);
      fonte = c;
    } else {
      const c = document.createElement('canvas');
      c.width = tela.width; c.height = tela.height;
      const ctx = c.getContext('2d');
      if (!ctx) throw semContexto();
      ctx.putImageData(imagem as ImageData, 0, 0);
      fonte = c;
    }
    nossa = true;
  } else if (typeof tela.convertToBlob === 'function' || typeof tela.toBlob === 'function') {
    fonte = imagem as OffscreenCanvas | HTMLCanvasElement;
  } else {
    throw new ErroOcr('INVALIDO', undefined, 'tipo de imagem não aceito pelo OCR');
  }
  let blob: Blob | null;
  try {
    if ('convertToBlob' in fonte) blob = await fonte.convertToBlob({ type: 'image/png' });
    else { const tela2: HTMLCanvasElement = fonte; blob = await new Promise<Blob | null>(r => tela2.toBlob(r, 'image/png')); }
  } catch (e) { throw comoErroOcr(e, 'INVALIDO'); }
  finally { if (nossa) { fonte.width = 0; fonte.height = 0; } }
  if (!blob || blob.size < 26) throw new ErroOcr('SEM_MEMORIA', undefined, 'não foi possível codificar a página em PNG');
  return { blob, largura: tela.width, altura: tela.height };
}

/** Cria o motor. Sem argumento usa o ambiente do navegador; os testes passam um ambiente de mentira. */
export function criarMotorOcr(ambiente?: AmbienteOcr): MotorOcr {
  const amb = ambiente ?? ambientePadrao();
  const limiteInicio = amb.limites?.inicializacaoMs ?? LIMITES_OCR.inicializacaoMs;
  const reciclarApos = amb.limites?.reciclarAposPaginas ?? LIMITES_OCR.reciclarAposPaginas;

  let worker: WorkerTesseract | null = null;
  let cru: WorkerCru | null = null;          // referência direta, para encerrar mesmo sem o `createWorker` ter respondido
  let noWorker = 0;                           // páginas feitas pelo worker atual
  let paginas = 0;
  let geracao = 0;                            // muda a cada encerramento: resposta de worker antigo é descartada
  let fila: Promise<unknown> = Promise.resolve();
  let sessao = 0;                             // muda a cada encerrar(): páginas que já estavam na fila são canceladas (não recriam worker)
  let ouvinte: ((p: ProgressoOcr) => void) | undefined;
  let ultimo: ProgressoOcr = { fase: 'preparando', fracao: 0 };
  let falharAtual: ((e: unknown) => void) | null = null;

  const avisar = (fase: ProgressoOcr['fase'], fracao: number) => {
    const f = Math.min(1, Math.max(0, fracao));
    if (fase === ultimo.fase && f <= ultimo.fracao) return;
    ultimo = { fase, fracao: f };
    try { ouvinte?.(ultimo); } catch { /* erro de quem ouve não derruba o OCR */ }
  };
  const aoProgresso = (m: MensagemTesseract) => {
    const p = typeof m?.progress === 'number' && Number.isFinite(m.progress) ? m.progress : 0;
    if (m?.status === 'recognizing text') { avisar('reconhecendo', p); return; }
    const peso = m?.status ? PESOS_DA_PREPARACAO[m.status] : undefined;
    if (peso && ultimo.fase === 'preparando') avisar('preparando', peso[0] + (peso[1] - peso[0]) * p);
  };
  const aoErro = (e: unknown) => { falharAtual?.(comoErroOcr(e)); };

  function matar(): void {
    geracao++;
    const w = worker, c = cru;
    worker = null; cru = null; noWorker = 0;
    try { c?.terminate(); } catch { /* já encerrado */ }
    try { void w?.terminate()?.catch?.(() => {}); } catch { /* já encerrado */ }
  }

  /** Corre `trabalho` contra: cancelamento, erro avisado pelo worker e tempo-limite. Em qualquer um, o worker é encerrado. */
  async function vigiar<T>(trabalho: Promise<T>, ms: number, sinal?: AbortSignal): Promise<T> {
    let aoAbortar: (() => void) | undefined;
    const interrupcao = new Promise<never>((_, rejeitar) => {
      falharAtual = rejeitar;
      if (sinal) { aoAbortar = () => rejeitar(new ErroOcr('CANCELADO')); sinal.addEventListener('abort', aoAbortar, { once: true }); }
    });
    interrupcao.catch(() => {});
    trabalho.catch(() => {});
    try { return await comLimite(Promise.race([trabalho, interrupcao]), ms); }
    catch (e) { matar(); throw comoErroOcr(e); }
    finally { falharAtual = null; if (sinal && aoAbortar) sinal.removeEventListener('abort', aoAbortar); }
  }

  async function obterWorker(sinal?: AbortSignal): Promise<WorkerTesseract> {
    if (worker) return worker;
    ultimo = { fase: 'preparando', fracao: 0 };
    const minha = geracao;
    let lib: BibliotecaTesseract;
    try { lib = await amb.carregar(); } catch (e) { throw comoErroOcr(e); }
    if (sinal?.aborted || minha !== geracao) throw new ErroOcr('CANCELADO');
    const chamada = montarOpcoes(amb.base, { progresso: aoProgresso, erro: aoErro });   // confere e lança se algo sair do lugar
    const nascido = capturarWorker(amb.escopo, () => lib.createWorker(chamada.idiomas, chamada.oem, chamada.opcoes));
    cru = nascido.worker;
    const pronto = await vigiar(Promise.resolve(nascido.valor), limiteInicio, sinal);
    if (minha !== geracao) { try { void pronto.terminate(); } catch { /* nada */ } throw new ErroOcr('CANCELADO'); }
    worker = pronto;
    avisar('preparando', 1);
    return pronto;
  }

  async function umaPagina(imagem: ImagemOcr, o: OpcoesDaPagina): Promise<PaginaOcr> {
    if (o.sinal?.aborted) throw new ErroOcr('CANCELADO');
    if (!(o.dpi >= 50 && o.dpi <= 1200)) throw new ErroOcr('INVALIDO', undefined, `dpi inválido: ${o.dpi}`);
    ouvinte = o.progresso;
    try {
      const { blob, largura, altura } = await comoPng(imagem);
      const w = await obterWorker(o.sinal);
      if (o.sinal?.aborted) { matar(); throw new ErroOcr('CANCELADO'); }
      ultimo = { fase: 'reconhecendo', fracao: -1 };
      avisar('reconhecendo', 0);
      const parametros: Record<string, unknown> = { user_defined_dpi: String(Math.round(o.dpi)) };
      if (o.endireitar) parametros.rotateAuto = true;
      // saída: só texto e blocos (com palavras e caixas); hOCR, TSV, PDF e imagens ficam desligados (memória e tempo)
      const resposta = await vigiar(w.recognize(blob, parametros, { text: true, blocks: true }), o.limiteMs ?? limiteDaPagina(largura, altura), o.sinal);
      paginas++; noWorker++;
      const pagina = deTesseract(resposta?.data, { largura, altura, dpi: o.dpi });
      avisar('reconhecendo', 1);
      if (noWorker >= reciclarApos) matar();
      return pagina;
    } finally { ouvinte = undefined; }
  }

  return {
    preparar(o) {
      const minha = sessao;
      const passo = fila.catch(() => {}).then(async () => {
        if (o?.sinal?.aborted || minha !== sessao) throw new ErroOcr('CANCELADO');
        ouvinte = o?.progresso;
        try { await obterWorker(o?.sinal); } finally { ouvinte = undefined; }
      });
      fila = passo;
      return passo;
    },
    reconhecer(imagem, o) {
      const minha = sessao;
      const passo = fila.catch(() => {}).then(() => {
        if (minha !== sessao) throw new ErroOcr('CANCELADO');
        return umaPagina(imagem, o);
      });
      fila = passo;
      return passo;
    },
    encerrar() { sessao++; falharAtual?.(new ErroOcr('CANCELADO')); matar(); },
    get ativo() { return worker !== null || cru !== null; },
    get paginas() { return paginas; },
  };
}
