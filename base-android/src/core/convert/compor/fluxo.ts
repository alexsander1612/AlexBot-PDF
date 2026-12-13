/**
 * Fase C (C07, Bento): paginação do fluxo (WORKER). Coloca os itens de `itens.ts` página a página:
 *  - linha que não cabe vai para a próxima página (sem cortar linha);
 *  - título não fica sozinho no fim da página (o grupo título + 1ª linha do parágrafo seguinte sobe junto);
 *  - tabela atravessa páginas por linha da tabela (uma linha pode ser partida entre páginas, célula a célula);
 *    a(s) linha(s) de cabeçalho (`cabecalho` do arquivo) são repetidas no topo de cada página nova;
 *  - cabeçalho e rodapé: parágrafos com `papel` cabecalho/rodape, desenhados em toda página, fora da área do texto.
 * Sem numeração de página (decisão Q14 da arquitetura). Espaço vertical no topo da página não entra.
 */
import type { PDFPage } from '@cantoo/pdf-lib';
import type { Bloco, Pagina, RGB } from '../contrato.ts';
import { ConvertError } from '../erros.ts';
import { BASE_PADRAO, PAD_CELULA, blocoParaItens } from './itens.ts';
import type { ContextoItens, Item, ItemTabela, LinhaTabela } from './itens.ts';
import { corPdf, desenharItem, geometriaDe } from './desenho.ts';
import type { Motor } from './desenho.ts';

const COR_BORDA: RGB = [0.55, 0.55, 0.55];
const TOTAL_GRUPO = 12;

export async function comporFluxo(m: Motor, pagina: Pagina, blocos: Bloco[]): Promise<number> {
  const g = geometriaDe(pagina);
  const ehMarginal = (b: Bloco) => b.tipo === 'p' && (b.papel === 'cabecalho' || b.papel === 'rodape');
  const ctxPara = (alturaMax: number): ContextoItens => ({ fontes: m.fontes, ctx: m.ctx, imagens: m.doc.imagens, alturaMax, emCelula: false });

  let cab: Item[] = []; let rod: Item[] = [];
  for (const b of blocos) {
    if (!ehMarginal(b)) continue;
    const alvo = b.tipo === 'p' && b.papel === 'cabecalho' ? cab : rod;
    alvo.push(...await blocoParaItens(b, BASE_PADRAO, g.larg, ctxPara(g.base - g.topo)));
  }
  let topoCorpo = g.topo + alturaDe(cab);
  let baseCorpo = g.base - alturaDe(rod);
  if (baseCorpo - topoCorpo < 40) { cab = []; rod = []; topoCorpo = g.topo; baseCorpo = g.base; }

  const itens: Item[] = [];
  const cc = ctxPara(Math.max(20, baseCorpo - topoCorpo));
  for (let i = 0; i < blocos.length; i++) {
    const b = blocos[i];
    if (!ehMarginal(b)) itens.push(...await blocoParaItens(b, BASE_PADRAO, g.larg, cc));
    if (i % 50 === 49) { m.ctx.conferir(); await m.ctx.ceder(); }
  }

  let page!: PDFPage;
  let y = topoCorpo;
  let ocupado = false;
  let paginas = 0;

  const novaPagina = async (): Promise<void> => {
    page = m.pdf.addPage([g.W, g.H]);
    paginas++;
    y = topoCorpo;
    ocupado = false;
    let yc = g.topo;
    for (const it of cab) { if (it.k === 'linha' || it.k === 'imagem') await desenharItem(m, page, g.H, it, g.esq, yc); yc += it.altura; }
    let yr = baseCorpo;
    for (const it of rod) { if (it.k === 'linha' || it.k === 'imagem') await desenharItem(m, page, g.H, it, g.esq, yr); yr += it.altura; }
    await m.ctx.ceder();
  };

  /** Altura do grupo que começa em i: títulos (manter) e o primeiro item que vem logo depois. */
  const alturaGrupo = (i: number): number => {
    let s = 0; let j = i;
    for (; j < itens.length && itens[j].manter && j - i < TOTAL_GRUPO; j++) s += itens[j].altura;
    const prox = itens[j];
    if (prox && (prox.k === 'linha' || prox.k === 'imagem')) s += prox.altura;
    return s;
  };

  const repetirCabecalho = async (t: ItemTabela): Promise<void> => {
    for (const h of t.linhas) if (h.cabecalho) await colocarLinha(t, h, false);
  };

  const colocarLinha = async (t: ItemTabela, l: LinhaTabela, repete: boolean): Promise<void> => {
    const cels = l.celulas;
    const idx = cels.map(() => 0);
    for (;;) {
      const restante = baseCorpo - y - 2 * PAD_CELULA;
      const n: number[] = [];
      let consumiu = false;
      let altMax = 0;
      let pendente = false;
      for (let c = 0; c < cels.length; c++) {
        const its = cels[c].itens;
        let h = 0; let k = 0;
        while (idx[c] + k < its.length) {
          const hi = its[idx[c] + k].altura;
          if (h + hi > restante && (ocupado || h > 0)) break;   // página vazia: força ao menos um item (cabe sempre)
          h += hi; k++;
        }
        n.push(k);
        if (k > 0) consumiu = true;
        if (h > altMax) altMax = h;
        if (idx[c] + k < its.length) pendente = true;
      }
      if (!consumiu && pendente) {
        if (!ocupado) throw new ConvertError('INTERNO');
        await novaPagina();
        if (repete) await repetirCabecalho(t);
        continue;
      }
      const altura = altMax + 2 * PAD_CELULA;
      for (let c = 0; c < cels.length; c++) {
        const cel = cels[c];
        page.drawRectangle({ x: g.esq + cel.x, y: g.H - (y + altura), width: cel.largura, height: altura, borderColor: corPdf(COR_BORDA), borderWidth: 0.5, color: corPdf(cel.fundo) });
        let yi = y + PAD_CELULA;
        for (let q = 0; q < n[c]; q++) {
          const it = cel.itens[idx[c] + q];
          if (it.k === 'linha' || it.k === 'imagem') await desenharItem(m, page, g.H, it, g.esq + cel.x + PAD_CELULA, yi);
          yi += it.altura;
        }
      }
      y += altura;
      ocupado = true;
      for (let c = 0; c < cels.length; c++) idx[c] += n[c];
      if (!pendente) return;
      await novaPagina();
      if (repete) await repetirCabecalho(t);
    }
  };

  await novaPagina();
  const total = itens.length;
  for (let i = 0; i < itens.length; i++) {
    if (i % 200 === 0) { m.ctx.progresso(i, total); await m.ctx.ceder(); }
    const it = itens[i];
    if (it.k === 'quebra') { if (ocupado) await novaPagina(); continue; }
    if (it.k === 'tabela') {
      for (const l of it.linhas) await colocarLinha(it, l, true);
      if (ocupado && y + 6 <= baseCorpo) y += 6;
      continue;
    }
    if (it.k === 'espaco') { if (ocupado && y + it.altura <= baseCorpo) y += it.altura; continue; }
    if (ocupado && (it.manter ? y + alturaGrupo(i) > baseCorpo : y + it.altura > baseCorpo)) await novaPagina();
    await desenharItem(m, page, g.H, it, g.esq, y);
    y += it.altura;
    ocupado = true;
  }
  m.ctx.progresso(total, total);
  return paginas;
}

function alturaDe(itens: Item[]): number {
  let s = 0;
  for (const it of itens) s += it.altura;
  return s;
}
