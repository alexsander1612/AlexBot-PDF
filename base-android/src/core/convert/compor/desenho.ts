/**
 * Fase C (C07, Bento): desenho no PDF (WORKER). Converte itens (coordenadas do topo, y para baixo) em operações do
 * pdf-lib (origem embaixo). Também: geometria da página, imagens (uma vez por documento) e links clicáveis.
 *
 * Links: só `linkSeguro` (http, https, mailto), como em src/core/pdf/links.ts. O texto sem link não cria anotação.
 */
import { PDFName, PDFString, rgb } from '@cantoo/pdf-lib';
import type { PDFDocument, PDFImage, PDFPage } from '@cantoo/pdf-lib';
import type { Ctx, DocModel, IdImagem, Pagina, RGB } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import { PAGINA_A4 } from '../modelo.ts';
import type { Fontes } from './fontes.ts';
import type { ItemImagem, ItemLinha } from './itens.ts';
import type { Linha, Pedaco } from './quebra.ts';

export interface Motor {
  pdf: PDFDocument;
  ctx: Ctx;
  fontes: Fontes;
  doc: DocModel;
  imgs: Map<IdImagem, Promise<PDFImage | null>>;
}

export interface Geometria { W: number; H: number; esq: number; dir: number; topo: number; base: number; larg: number }

const num = (v: unknown, padrao: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : padrao);

/** Página de origem (ou A4) com tamanho e margens sanitizados. */
export function geometriaDe(p: Pagina | undefined): Geometria {
  const origem = p ?? PAGINA_A4;
  const W = Math.min(14400, Math.max(72, num(origem.largura, PAGINA_A4.largura)));
  const H = Math.min(14400, Math.max(72, num(origem.altura, PAGINA_A4.altura)));
  const m = origem.margem ?? PAGINA_A4.margem!;
  const lim = (v: unknown, pad: number, lado: number) => Math.min(lado / 3, Math.max(0, num(v, pad)));
  const esq = lim(m.esquerda, 70.87, W), dir = lim(m.direita, 70.87, W);
  const topo = lim(m.cima, 70.87, H), baixo = lim(m.baixo, 70.87, H);
  return { W, H, esq, dir, topo, base: H - baixo, larg: W - esq - dir };
}

export function corPdf(c: RGB | undefined) {
  if (!c) return undefined;
  const v = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
  return rgb(v(c[0]), v(c[1]), v(c[2]));
}

/** Imagem embutida uma vez por documento (JPEG e PNG; o resto já foi convertido pelo Ctx). */
export function imagemPdf(m: Motor, id: IdImagem): Promise<PDFImage | null> {
  let p = m.imgs.get(id);
  if (!p) {
    p = (async () => {
      const d = m.doc.imagens.get(id);
      if (!d) return null;
      return d.mime === 'image/jpeg' ? m.pdf.embedJpg(d.bytes) : m.pdf.embedPng(d.bytes);
    })();
    m.imgs.set(id, p);
  }
  return p;
}

/** Anotação de link (URI) sobre um retângulo da página. Só URL que passa em linkSeguro. */
export function anotarLink(m: Motor, page: PDFPage, x1: number, y1: number, x2: number, y2: number, url: string | undefined): void {
  const seguro = linkSeguro(url);
  if (!seguro || !(x2 > x1) || !(y2 > y1)) return;
  const ctx = m.pdf.context;
  const acao = ctx.obj({ Type: PDFName.of('Action'), S: PDFName.of('URI'), URI: PDFString.of(seguro) });
  const anot = ctx.obj({ Type: PDFName.of('Annot'), Subtype: PDFName.of('Link'), Rect: [x1, y1, x2, y2], Border: [0, 0, 0], A: acao });
  page.node.addAnnot(ctx.register(anot));
}

/**
 * Desenha uma linha de texto com a origem (x, yTopo) do canto superior esquerdo do quadro e `largura` já alinhada.
 * `justificar`: não funde pedaços (cada espaço tem a sua largura).
 */
export function desenharLinha(m: Motor, page: PDFPage, H: number, linha: Linha, x: number, yTopo: number, justificar: boolean): void {
  let cx = x;
  const grupos: Pedaco[] = [];
  for (const p of linha.pedacos) {
    const ultimo = grupos[grupos.length - 1];
    if (!justificar && ultimo && mesmoEstilo(ultimo, p)) {
      grupos[grupos.length - 1] = { ...ultimo, texto: ultimo.texto + p.texto, largura: ultimo.largura + p.largura };
    } else grupos.push({ ...p });
  }
  for (const g of grupos) {
    const base = yTopo + linha.asc - g.elevacao;
    if (g.texto.trim() !== '') {
      page.drawText(g.texto, { x: cx, y: H - base, size: g.tamanho, font: g.font, color: corPdf(g.cor) });
      const yPdf = H - base;
      if (g.sublinhado) page.drawLine({ start: { x: cx, y: yPdf - g.tamanho * 0.12 }, end: { x: cx + g.largura, y: yPdf - g.tamanho * 0.12 }, thickness: Math.max(0.5, g.tamanho * 0.06), color: corPdf(g.cor) });
      if (g.riscado) page.drawLine({ start: { x: cx, y: yPdf + g.tamanho * 0.3 }, end: { x: cx + g.largura, y: yPdf + g.tamanho * 0.3 }, thickness: Math.max(0.5, g.tamanho * 0.06), color: corPdf(g.cor) });
      if (g.link) anotarLink(m, page, cx, H - (yTopo + linha.altura), cx + g.largura, H - yTopo, g.link);
    }
    cx += g.largura;
  }
}

function mesmoEstilo(a: Pedaco, b: Pedaco): boolean {
  return a.font === b.font && a.tamanho === b.tamanho && a.elevacao === b.elevacao
    && a.link === b.link && a.sublinhado === b.sublinhado && a.riscado === b.riscado
    && JSON.stringify(a.cor ?? null) === JSON.stringify(b.cor ?? null);
}

/** Desenha um item de linha ou imagem em (x do quadro, yTopo). Alinhamento: centro e direita dentro de `larg`. */
export async function desenharItem(m: Motor, page: PDFPage, H: number, item: ItemLinha | ItemImagem, x: number, yTopo: number): Promise<void> {
  if (item.k === 'imagem') {
    const img = await imagemPdf(m, item.id);
    if (!img) return;
    page.drawImage(img, { x: x + item.recuo, y: H - yTopo - item.altura, width: item.largura, height: item.altura });
    return;
  }
  const folga = Math.max(0, item.larg - item.linha.largura);
  const off = item.alinha === 'centro' ? folga / 2 : item.alinha === 'direita' ? folga : 0;
  if (item.marca) desenharLinha(m, page, H, item.marca.linha, x + item.marca.x, yTopo, false);
  desenharLinha(m, page, H, item.linha, x + item.recuo + off, yTopo, item.alinha === 'justificado');
}
