/**
 * Rasterização de páginas do PDF para a conversão (C02, Fase C). Dona: Lia.
 *
 * RODA NA JANELA. O pdf.js desenha num `canvas` de verdade e cede a vez sozinho a cada 15 ms; dentro de um
 * worker ele pediria OffscreenCanvas + fontes sem `document` (FontFace no worker), caminho que o pdf.js 4.10 não
 * documenta como suportado: fica como otimização futura, não como base (plano do Atlas, seção 1.2).
 *
 * Regras de memória (seção 1.4): UM canvas reutilizado, uma página por vez, teto de megapixels por página (o dpi
 * cai sozinho e o chamador avisa), `page.cleanup()` depois de cada página e `liberar()` no fim do trabalho.
 *
 * PÁGINA SEM O TEXTO (técnica A, a principal): o pdf.js recebe do worker dele a lista de operadores da página em
 * pedaços e cada pedaço passa por `page._renderPageChunk(pedaco, estado)`. Durante o desenho trocamos esse método,
 * SÓ nesta página e SÓ para o estado deste desenho, por um que tira os operadores que mostram texto
 * (showText e variantes). Traços, imagens, sombreamentos, recortes e Form XObjects (que o pdf.js já entrega
 * achatados na mesma lista) ficam como estão. Depende de dois nomes internos do pdf.js 4.10.38
 * (`_renderPageChunk` e `_intentStates`): `suportaSemTexto()` confere, e tests/convert-pdf.test.ts falha se uma
 * troca de versão do pdf.js mudar isso. Sem suporte, vale a técnica B (`semTexto.ts`) ou o plano B (sem fundo).
 *
 * As partes puras (tamanho, filtro) rodam no node; o desenho só existe com canvas (script de navegador).
 */
import type { PDFPageProxy } from 'pdfjs-dist';
import { ConvertError } from '../erros.ts';
import { LIMITES, dpiQueCabe } from '../limites.ts';

/* ───────────────────────── tamanho ───────────────────────── */

/**
 * Maior lado do canvas, em pixels. O teto de megapixels já segura a área; este segura páginas muito compridas
 * (um rolo de 20 cm × 5 m passaria do maior lado que o canvas do WebView aceita).
 */
export const LADO_MAXIMO = 8192;

export interface TamanhoRaster {
  /** pixels */
  largura: number; altura: number;
  /** dpi efetivo (menor que o pedido quando a página passa do teto) */
  dpi: number;
  /** fator do pdf.js: pixels por ponto */
  escala: number;
  reduzido: boolean;
}

/** Tamanho do bitmap de uma página de `larguraPt` × `alturaPt` pontos (já com a rotação) ao dpi pedido. Pura. */
export function tamanhoRaster(larguraPt: number, alturaPt: number, dpiPedido: number = LIMITES.raster.dpiPadrao): TamanhoRaster {
  if (!(larguraPt > 0 && alturaPt > 0) || !Number.isFinite(larguraPt * alturaPt)) throw new ConvertError('INVALIDO');
  const pedido = Math.min(Math.max(1, dpiPedido || LIMITES.raster.dpiPadrao), Math.max(...LIMITES.raster.dpis));
  let { dpi, reduzido } = dpiQueCabe(larguraPt, alturaPt, pedido);
  if (pedido !== dpiPedido) reduzido = reduzido || dpiPedido > pedido;
  const maiorLado = Math.max(larguraPt, alturaPt) / 72 * dpi;
  if (maiorLado > LADO_MAXIMO) { dpi = Math.max(1, Math.floor(dpi * LADO_MAXIMO / maiorLado)); reduzido = true; }
  const escala = dpi / 72;
  return { largura: Math.max(1, Math.round(larguraPt * escala)), altura: Math.max(1, Math.round(alturaPt * escala)), dpi, escala, reduzido };
}

/* ───────────────────────── filtro da lista de operadores (página sem texto) ───────────────────────── */

/** Números dos operadores do pdf.js 4.10 que usamos (o teste confere com `pdfjs.OPS`). */
export const OPS_USADOS = {
  save: 10, restore: 11, setTextRenderingMode: 38,
  showText: 44, showSpacedText: 45, nextLineShowText: 46, nextLineSetSpacingShowText: 47,
  paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, beginGroup: 76, endGroup: 77, beginAnnotation: 80, endAnnotation: 81,
} as const;

export interface PedacoDeOperadores { fnArray: number[]; argsArray: unknown[]; length?: number; lastChunk?: boolean; separateAnnots?: unknown }

export interface FiltroSemTexto {
  /** Devolve o pedaço sem os operadores de texto (o estado segue de um pedaço para o outro). */
  aplicar<T extends PedacoDeOperadores>(pedaco: T): T;
  /** operadores de texto tirados */
  readonly removidos: number;
  /** textos mantidos, sem pintar, porque servem de recorte (modos 4 a 7) */
  readonly recortes: number;
}

/**
 * Filtro com estado para a lista de operadores de UMA página. Pura (não toca no pdf.js).
 * - Texto comum (modos 0 a 3): o operador sai.
 * - Texto que também é recorte (modos 4 a 6): fica, mas no modo 7 (só recorte, não pinta); modo 7: fica.
 * - Texto dentro de anotação (carimbo, campo, texto livre): fica. O `getTextContent` também não o devolve como
 *   texto, então ele pertence ao fundo.
 */
export function criarFiltroSemTexto(): FiltroSemTexto {
  const O = OPS_USADOS;
  let modo = 0, anotacao = 0, removidos = 0, recortes = 0;
  const pilha: number[] = [];
  return {
    get removidos() { return removidos; },
    get recortes() { return recortes; },
    aplicar<T extends PedacoDeOperadores>(pedaco: T): T {
      const fn: number[] = [], args: unknown[] = [];
      const n = pedaco.fnArray.length;
      for (let i = 0; i < n; i++) {
        const op = pedaco.fnArray[i], a = pedaco.argsArray[i];
        switch (op) {
          case O.save: case O.paintFormXObjectBegin: case O.beginGroup:
            if (pilha.length < 100_000) pilha.push(modo); break;
          case O.restore: case O.paintFormXObjectEnd: case O.endGroup:
            if (pilha.length) modo = pilha.pop()!; break;
          case O.beginAnnotation: pilha.push(modo); anotacao++; break;
          case O.endAnnotation: if (pilha.length) modo = pilha.pop()!; if (anotacao > 0) anotacao--; break;
          case O.setTextRenderingMode: { const v = Array.isArray(a) ? Number(a[0]) : NaN; if (Number.isFinite(v)) modo = v | 0; break; }
          case O.showText: case O.showSpacedText: case O.nextLineShowText: case O.nextLineSetSpacingShowText:
            if (anotacao > 0) break;
            if (modo === 7) { recortes++; break; }
            if (modo >= 4 && modo <= 6) {
              fn.push(O.setTextRenderingMode, op, O.setTextRenderingMode);
              args.push([7], a, [modo]);
              recortes++; removidos++;
              continue;
            }
            removidos++;
            continue;
          default: break;
        }
        fn.push(op); args.push(a);
      }
      return { ...pedaco, fnArray: fn, argsArray: args, length: fn.length };
    },
  };
}

interface PaginaInterna {
  _intentStates?: Map<unknown, unknown>;
  _renderPageChunk?: (pedaco: PedacoDeOperadores, estado: unknown) => void;
}

/** O pdf.js desta versão tem os dois pontos internos de que o filtro precisa? */
export function suportaSemTexto(page: PDFPageProxy): boolean {
  const p = page as unknown as PaginaInterna;   // _renderPageChunk é privado no pdf.js: o tipo público não o declara
  return typeof p._renderPageChunk === 'function' && p._intentStates instanceof Map;
}

export interface FiltroInstalado<R> { resultado: R; filtro: FiltroSemTexto; remover(): void }

/**
 * Chama `iniciar()` (que tem de começar UM desenho ou UMA leitura de operadores desta página, por exemplo
 * `() => page.render(...)` ou `() => page.getOperatorList()`) com o filtro sem texto ligado só para ele.
 * Quem chama TEM de chamar `remover()` quando a tarefa terminar (com sucesso ou não): ele tira o filtro e descarta
 * a lista filtrada, para nenhum desenho posterior reaproveitá-la.
 * Lança NAO_SUPORTADO se o pdf.js não tiver os pontos internos ou se já houver uma lista desta página em memória
 * com a mesma chave (chame `page.cleanup()` antes).
 */
export function comFiltroSemTexto<R>(page: PDFPageProxy, iniciar: () => R): FiltroInstalado<R> {
  if (!suportaSemTexto(page)) throw new ConvertError('NAO_SUPORTADO');
  const p = page as unknown as Required<PaginaInterna>;   // mesmo motivo: membro privado do pdf.js
  const antes = new Set(p._intentStates.values());
  const original = p._renderPageChunk;
  const filtro = criarFiltroSemTexto();
  let alvo: unknown = null;
  p._renderPageChunk = function (this: unknown, pedaco: PedacoDeOperadores, estado: unknown) {
    return original.call(this, alvo !== null && estado === alvo ? filtro.aplicar(pedaco) : pedaco, estado);
  };
  const remover = () => {
    delete (p as PaginaInterna)._renderPageChunk;             // volta a valer o método da classe
    if (alvo !== null) for (const [chave, estado] of p._intentStates) if (estado === alvo) p._intentStates.delete(chave);
  };
  let resultado: R;
  try { resultado = iniciar(); } catch (e) { remover(); throw e; }
  // os pedaços só chegam depois (mensagem do worker): dá tempo de achar o estado que `iniciar` acabou de criar
  for (const estado of p._intentStates.values()) if (!antes.has(estado)) alvo = estado;
  if (alvo === null) {
    const tarefa = resultado as { cancel?: () => void } | null;
    try { tarefa?.cancel?.(); } catch { /* já terminou */ }
    remover();
    throw new ConvertError('NAO_SUPORTADO');
  }
  return { resultado, filtro, remover };
}

/* ───────────────────────── desenho (janela) ───────────────────────── */

export type MimeRaster = 'image/jpeg' | 'image/png' | 'image/webp';

export interface OpcoesRaster {
  /** 72, 150 (padrão) ou 300; cai sozinho se a página passar do teto */
  dpi?: number;
  /** desenhar a página sem os operadores de texto (fundo do modo "Aparência idêntica") */
  semTexto?: boolean;
  /** desenhar as anotações (carimbos, campos preenchidos); padrão: sim */
  anotacoes?: boolean;
  sinal?: AbortSignal;
}
export interface PaginaDesenhada extends TamanhoRaster {
  /** O canvas é EMPRESTADO: vale até a próxima chamada de `desenhar`/`codificar` ou até `liberar()`. */
  canvas: HTMLCanvasElement;
  semTexto: boolean;
  /** só com `semTexto`: quantos operadores de texto saíram e quantos ficaram como recorte */
  textoRemovido: number; recortes: number;
}
export interface PaginaCodificada extends TamanhoRaster { mime: MimeRaster; bytes: Uint8Array; semTexto: boolean; textoRemovido: number; recortes: number }

export interface Rasterizador {
  desenhar(page: PDFPageProxy, opcoes?: OpcoesRaster): Promise<PaginaDesenhada>;
  /** Desenha e codifica (qualidade 0..1 para JPEG e WEBP; padrão 0,9). O canvas fica pronto para a próxima página. */
  codificar(page: PDFPageProxy, mime: MimeRaster, opcoes?: OpcoesRaster & { qualidade?: number }): Promise<PaginaCodificada>;
  /** Solta a memória do canvas (largura e altura 0). Chame no fim do trabalho e ao cancelar. */
  liberar(): void;
}

const ANOTACOES_DESLIGADAS = 0, ANOTACOES_LIGADAS = 1;      // AnnotationMode.DISABLE / ENABLE (o teste confere)
export const MODO_ANOTACAO = { desligadas: ANOTACOES_DESLIGADAS, ligadas: ANOTACOES_LIGADAS } as const;

const ehCancelamento = (e: unknown) => (e as { name?: string } | null)?.name === 'RenderingCancelledException';

function paraBlob(canvas: HTMLCanvasElement, mime: MimeRaster, qualidade: number): Promise<Blob> {
  return new Promise((ok, falha) => {
    try {
      canvas.toBlob(b => {
        if (!b) falha(new ConvertError('SEM_MEMORIA'));
        else if (b.type !== mime) falha(new ConvertError('NAO_SUPORTADO'));      // o WebView devolveu PNG no lugar do pedido
        else ok(b);
      }, mime, qualidade);
    } catch { falha(new ConvertError('SEM_MEMORIA')); }
  });
}

/**
 * Cria o rasterizador do trabalho (um canvas, reutilizado). Só na janela.
 * `criarCanvas` existe para o script de verificação; o padrão é `document.createElement('canvas')`.
 */
export function criarRasterizador(criarCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')): Rasterizador {
  let canvas: HTMLCanvasElement | null = null;
  let ocupado = false;

  async function desenhar(page: PDFPageProxy, opcoes: OpcoesRaster = {}): Promise<PaginaDesenhada> {
    if (ocupado) throw new ConvertError('OCUPADO');
    if (opcoes.sinal?.aborted) throw new ConvertError('CANCELADO');
    ocupado = true;
    let instalado: FiltroInstalado<ReturnType<PDFPageProxy['render']>> | null = null;
    try {
      const base = page.getViewport({ scale: 1 });
      const t = tamanhoRaster(base.width, base.height, opcoes.dpi);
      const viewport = page.getViewport({ scale: t.escala });
      canvas ??= criarCanvas();
      // mudar o tamanho já limpa o canvas; se for igual, zera antes para forçar a limpeza
      if (canvas.width === t.largura && canvas.height === t.altura) canvas.width = 0;
      canvas.width = t.largura; canvas.height = t.altura;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx || canvas.width !== t.largura || canvas.height !== t.altura) throw new ConvertError('SEM_MEMORIA');
      const parametros = {
        canvasContext: ctx, viewport, background: '#ffffff',
        annotationMode: opcoes.anotacoes === false ? ANOTACOES_DESLIGADAS : ANOTACOES_LIGADAS,
      };
      if (opcoes.semTexto) {
        page.cleanup();                                         // nenhuma lista antiga desta página pode ser reaproveitada
        instalado = comFiltroSemTexto(page, () => page.render(parametros));
      }
      const tarefa = instalado ? instalado.resultado : page.render(parametros);
      const aoCancelar = () => { try { tarefa.cancel(); } catch { /* já terminou */ } };
      opcoes.sinal?.addEventListener('abort', aoCancelar, { once: true });
      try { await tarefa.promise; }
      catch (e) {
        if (opcoes.sinal?.aborted || ehCancelamento(e)) throw new ConvertError('CANCELADO');
        throw e instanceof RangeError ? new ConvertError('SEM_MEMORIA') : new ConvertError('INTERNO');
      } finally { opcoes.sinal?.removeEventListener('abort', aoCancelar); }
      return { ...t, canvas, semTexto: !!opcoes.semTexto, textoRemovido: instalado?.filtro.removidos ?? 0, recortes: instalado?.filtro.recortes ?? 0 };
    } finally {
      instalado?.remover();
      try { page.cleanup(); } catch { /* desenho ainda em curso: o pdf.js limpa ao terminar */ }
      ocupado = false;
    }
  }

  async function codificar(page: PDFPageProxy, mime: MimeRaster, opcoes: OpcoesRaster & { qualidade?: number } = {}): Promise<PaginaCodificada> {
    const d = await desenhar(page, opcoes);
    const q = Math.min(1, Math.max(0.1, opcoes.qualidade ?? 0.9));
    const blob = await paraBlob(d.canvas, mime, q);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (opcoes.sinal?.aborted) throw new ConvertError('CANCELADO');
    const { canvas: _emprestado, ...resto } = d;
    void _emprestado;
    return { ...resto, mime, bytes };
  }

  function liberar() {
    if (canvas) { canvas.width = 0; canvas.height = 0; canvas = null; }
  }

  return { desenhar, codificar, liberar };
}
