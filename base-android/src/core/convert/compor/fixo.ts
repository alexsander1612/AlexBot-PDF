/**
 * Fase C (C07, Bento): páginas fixas → PDF (WORKER). Cada página tem o tamanho dela; fundo e imagens nas posições
 * dadas; caixas de texto com as linhas já prontas: cada linha é quebrada na largura da caixa, e o que não cabe na
 * altura da caixa é descartado (sem cortar no meio de linha).
 * Rotação da caixa (0, 90, 180, 270): o texto é girado no sentido horário, como o /Rotate de página do PDF.
 */
import { degrees } from '@cantoo/pdf-lib';
import type { PDFPage } from '@cantoo/pdf-lib';
import type { Caixa, PaginaFixa } from '../contrato.ts';
import { PAGINA_A4 } from '../modelo.ts';
import { BASE_PADRAO, trozosDe } from './itens.ts';
import type { ContextoItens } from './itens.ts';
import { corPdf, geometriaDe, imagemPdf } from './desenho.ts';
import type { Motor } from './desenho.ts';
import { quebrar } from './quebra.ts';

export async function comporFixo(m: Motor, paginas: PaginaFixa[]): Promise<number> {
  if (paginas.length === 0) { m.pdf.addPage([PAGINA_A4.largura, PAGINA_A4.altura]); return 1; }
  const c: ContextoItens = { fontes: m.fontes, ctx: m.ctx, imagens: m.doc.imagens, alturaMax: PAGINA_A4.altura, emCelula: false };
  let n = 0;
  for (const p of paginas) {
    const g = geometriaDe({ ...p.pagina, margem: { cima: 0, direita: 0, baixo: 0, esquerda: 0 } });
    const page: PDFPage = m.pdf.addPage([g.W, g.H]);
    n++;
    if (p.fundo) {
      const img = await imagemPdf(m, p.fundo);
      if (img) page.drawImage(img, { x: 0, y: 0, width: g.W, height: g.H });
    }
    for (const im of p.imagens ?? []) {
      const img = await imagemPdf(m, im.imagem);
      if (img && im.largura > 0 && im.altura > 0) page.drawImage(img, { x: im.x, y: g.H - im.y - im.altura, width: im.largura, height: im.altura });
    }
    for (const cx of p.caixas ?? []) await desenharCaixa(c, page, g.H, cx);
    m.ctx.progresso(n, paginas.length);
    await m.ctx.ceder();
  }
  return n;
}

const num = (v: unknown, padrao: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : padrao);

async function desenharCaixa(c: ContextoItens, page: PDFPage, H: number, cx: Caixa): Promise<void> {
  const rot = cx.rotacao === 90 || cx.rotacao === 180 || cx.rotacao === 270 ? cx.rotacao : 0;
  const bw = Math.min(20000, Math.max(1, num(cx.largura, 1)));
  const bh = Math.min(20000, Math.max(1, num(cx.altura, 1)));
  const x0 = num(cx.x, 0), y0 = num(cx.y, 0);
  // origem (canto de partida do texto) e eixos u (sentido da leitura) e v (sentido das linhas), em coordenadas do topo
  let ox: number, oy: number, ux: number, uy: number, vx: number, vy: number;
  switch (rot) {
    case 90: ox = x0 + bw; oy = y0; ux = 0; uy = 1; vx = -1; vy = 0; break;
    case 180: ox = x0 + bw; oy = y0 + bh; ux = -1; uy = 0; vx = 0; vy = -1; break;
    case 270: ox = x0; oy = y0 + bh; ux = 0; uy = -1; vx = 1; vy = 0; break;
    default: ox = x0; oy = y0; ux = 1; uy = 0; vx = 0; vy = 1;
  }
  const angulo = (360 - rot) % 360;
  let off = 0;
  for (const trechos of cx.linhas ?? []) {
    const trz = await trozosDe(Array.isArray(trechos) ? trechos : [], BASE_PADRAO, c);
    for (const L of quebrar(trz, { primeira: bw, demais: bw }, c.fontes.medir, BASE_PADRAO.tamanho)) {
      if (off + L.altura > bh + 0.5) return;
      let u = 0;
      for (const p of L.pedacos) {
        if (p.texto.trim() !== '') {
          const v = off + L.asc - p.elevacao;
          const px = ox + u * ux + v * vx, py = oy + u * uy + v * vy;
          page.drawText(p.texto, { x: px, y: H - py, size: p.tamanho, font: p.font, color: corPdf(p.cor), rotate: degrees(angulo) });
        }
        u += p.largura;
      }
      off += L.altura;
    }
  }
}
