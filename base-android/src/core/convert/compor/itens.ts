/**
 * Fase C (C07, Bento): DocModel → itens de altura conhecida (WORKER). Puro: só usa o Fontes e o Ctx injetados.
 *
 * Um item é a menor coisa que o paginador coloca numa página: uma linha de texto, uma imagem, um espaço vertical,
 * uma quebra de página ou uma tabela inteira (a tabela é colocada linha a linha pelo fluxo). Tudo em pontos.
 *
 *  - parágrafo: quebra por largura real; recuos; espaço antes e depois (padrão 0 e 6 pt).
 *  - título (níveis 1 a 6): negrito, 18 a 11 pt; `manter` = não separar do parágrafo seguinte.
 *  - lista: marcador (• ou número) na margem do nível, texto recuado 18 pt por nível.
 *  - código: Courier 9 pt, quebras de linha preservadas.
 *  - imagem: cabe na largura e na altura da área (reduz e avisa IMAGEM_REDUZIDA).
 *  - tabela: colunas com larguras do arquivo (normalizadas à largura da área) ou iguais; células com blocos.
 *    Tabela dentro de célula vira parágrafos com o texto (sem aninhar grades).
 */
import type { Alinhamento, Bloco, Celula, DocModel, Familia, IdImagem, ImagemDoc, Lista, Paragrafo, RGB, Tabela, Titulo, Trecho, Figura, Codigo } from '../modelo.ts';
import type { Ctx } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import { textoDoBloco } from '../adaptar.ts';
import type { EstiloTexto, Fontes } from './fontes.ts';
import { PEDE_CARLITO } from './fontes.ts';
import { quebrar } from './quebra.ts';
import type { Linha, Trozo } from './quebra.ts';

/** Recuo da lista por nível (pontos). */
export const RECUO_LISTA = 18;
/** Espaço interno de uma célula de tabela (pontos, cada lado). */
export const PAD_CELULA = 4;

export interface ItemLinha { k: 'linha'; altura: number; linha: Linha; recuo: number; larg: number; alinha: Alinhamento; manter: boolean; marca?: { linha: Linha; x: number } }
export interface ItemImagem { k: 'imagem'; altura: number; largura: number; id: IdImagem; recuo: number; larg: number; manter: boolean }
export interface ItemEspaco { k: 'espaco'; altura: number; manter: boolean }
export interface ItemQuebra { k: 'quebra'; altura: 0; manter: false }
export interface CelulaItens { x: number; largura: number; itens: Item[]; fundo?: RGB }
export interface LinhaTabela { celulas: CelulaItens[]; cabecalho: boolean }
export interface ItemTabela { k: 'tabela'; altura: 0; manter: false; linhas: LinhaTabela[]; larguras: number[]; larg: number }
export type Item = ItemLinha | ItemImagem | ItemEspaco | ItemQuebra | ItemTabela;

export interface Base { familia: Familia; tamanho: number; negrito: boolean; italico: boolean; cor?: RGB }
export const BASE_PADRAO: Base = { familia: 'sem-serifa', tamanho: 11, negrito: false, italico: false };

export interface ContextoItens {
  fontes: Fontes;
  ctx: Ctx;
  imagens: DocModel['imagens'];
  /** Altura máxima de uma imagem ou de uma linha de célula (a área útil da página). */
  alturaMax: number;
  /** Dentro de célula: sem grades aninhadas, sem quebra de página. */
  emCelula: boolean;
}

const num = (v: unknown, padrao: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : padrao);
const limitar = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** Tira o que o PDF não pode desenhar: CR, controle e invisíveis; tab vira 4 espaços; \n fica. */
export function limparTexto(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​﻿]/g, '');
}

const espaco = (altura: number, manter = false): ItemEspaco => ({ k: 'espaco', altura, manter });

/** Trechos → pedaços com fonte escolhida (asincrono: a Carlito é embutida na primeira vez). */
export async function trozosDe(trechos: Trecho[], base: Base, c: ContextoItens): Promise<Trozo[]> {
  const out: Trozo[] = [];
  for (const t of trechos) {
    const texto0 = limparTexto(typeof t.texto === 'string' ? t.texto : '');
    if (texto0 === '') continue;
    const tam0 = limitar(num(t.tamanho, base.tamanho), 4, 200);
    const sobe = !!t.sobrescrito, desce = !!t.subscrito;
    const estilo: EstiloTexto = {
      familia: t.familia ?? base.familia,
      negrito: base.negrito || !!t.negrito,
      italico: base.italico || !!t.italico,
      calibri: PEDE_CARLITO.test(t.fonte ?? ''),
    };
    const { font, texto } = await c.fontes.escolher(texto0, estilo);
    out.push({
      texto, font,
      tamanho: sobe || desce ? tam0 * 0.7 : tam0,
      cor: t.cor ?? base.cor,
      link: linkSeguro(t.link),
      sublinhado: !!t.sublinhado,
      riscado: !!t.riscado,
      elevacao: sobe ? tam0 * 0.35 : desce ? -tam0 * 0.15 : 0,
    });
  }
  return out;
}

/** Linhas → itens. Justificação: estica os espaços de cada linha que não é a última do parágrafo. */
function itensDeLinhas(linhas: Linha[], o: { recuos: number[]; larg: number[]; alinha: Alinhamento; manter: boolean }): ItemLinha[] {
  return linhas.map((linha, i) => {
    const larg = o.larg[Math.min(i, o.larg.length - 1)];
    if (o.alinha === 'justificado' && !linha.ultima) {
      const espacos = linha.pedacos.filter(p => p.espaco);
      const extra = espacos.length > 0 ? (larg - linha.largura) / espacos.length : 0;
      if (extra > 0) {
        for (const p of espacos) p.largura += extra;
        linha.largura = larg;
      }
    }
    return {
      k: 'linha' as const,
      altura: linha.altura,
      linha,
      recuo: o.recuos[Math.min(i, o.recuos.length - 1)],
      larg,
      alinha: o.alinha,
      manter: o.manter,
    };
  });
}

async function paragrafo(p: Paragrafo, base: Base, larg: number, c: ContextoItens, manter = false): Promise<Item[]> {
  const esq = limitar(num(p.recuo?.esquerda, 0), 0, larg * 0.6);
  const pri = limitar(num(p.recuo?.primeira, 0), -larg * 0.3, larg * 0.6);
  const trz = await trozosDe(p.trechos ?? [], base, c);
  const linhas = quebrar(trz, { primeira: Math.max(1, larg - esq - pri), demais: Math.max(1, larg - esq) }, c.fontes.medir, base.tamanho);
  const out: Item[] = [];
  const antes = limitar(num(p.antes, 0), 0, 400);
  if (antes > 0) out.push(espaco(antes, manter));
  out.push(...itensDeLinhas(linhas, {
    recuos: [esq + pri, esq],
    larg: [Math.max(1, larg - esq - pri), Math.max(1, larg - esq)],
    alinha: p.alinhamento ?? 'esquerda',
    manter,
  }));
  const depois = limitar(num(p.depois, 6), 0, 400);
  if (depois > 0) out.push(espaco(depois, manter));
  return out;
}

async function titulo(t: Titulo, base: Base, larg: number, c: ContextoItens): Promise<Item[]> {
  const nivel = limitar(Math.floor(num(t.nivel, 1)), 1, 6);
  const tamanho = [18, 15, 13, 12, 11, 11][nivel - 1];
  const b: Base = { ...base, tamanho, negrito: true };
  const trz = await trozosDe(t.trechos ?? [], b, c);
  const linhas = quebrar(trz, { primeira: larg, demais: larg }, c.fontes.medir, tamanho);
  const out: Item[] = [espaco(12, true), ...itensDeLinhas(linhas, { recuos: [0], larg: [larg], alinha: t.alinhamento ?? 'esquerda', manter: true }), espaco(6, true)];
  return out;
}

async function lista(l: Lista, base: Base, larg: number, c: ContextoItens): Promise<Item[]> {
  const out: Item[] = [];
  const contagem: number[] = [];
  const itens = Array.isArray(l.itens) ? l.itens : [];
  const fonte = await c.fontes.escolher('•', { familia: base.familia, negrito: base.negrito, italico: base.italico, calibri: false });
  for (let i = 0; i < itens.length; i++) {
    const it = itens[i];
    const nivel = limitar(Math.floor(num(it.nivel, 0)), 0, 20);
    contagem.length = nivel + 1;
    contagem[nivel] = (contagem[nivel] ?? 0) + 1;
    const marcaTexto = l.ordenada ? `${contagem[nivel]}.` : fonte.texto;
    const desl = RECUO_LISTA * (nivel + 1);
    const largDentro = Math.max(10, larg - desl);
    const dentro: Item[] = [];
    for (const b of it.blocos ?? []) {
      for (const x of await blocoParaItens(b, base, largDentro, c)) {
        if (x.k === 'linha' || x.k === 'imagem') x.recuo += desl;
        if (x.k === 'tabela') continue;
        dentro.push(x);
      }
    }
    const marca = quebrar([{ texto: marcaTexto, font: fonte.font, tamanho: base.tamanho, elevacao: 0 }], { primeira: 1e9, demais: 1e9 }, c.fontes.medir, base.tamanho)[0];
    const primeira = dentro.find(x => x.k === 'linha') as ItemLinha | undefined;
    if (primeira) primeira.marca = { linha: marca, x: RECUO_LISTA * nivel };
    else dentro.unshift({ k: 'linha', altura: marca.altura, linha: { pedacos: [], largura: 0, altura: marca.altura, asc: marca.asc, ultima: true }, recuo: desl, larg: largDentro, alinha: 'esquerda', manter: false, marca: { linha: marca, x: RECUO_LISTA * nivel } });
    out.push(...dentro);
    if (i < itens.length - 1) out.push(espaco(3));
  }
  return out;
}

async function codigo(b: Codigo, larg: number, c: ContextoItens): Promise<Item[]> {
  const estilo: EstiloTexto = { familia: 'mono', negrito: false, italico: false, calibri: false };
  const texto = limparTexto(typeof b.texto === 'string' ? b.texto : '');
  const { font, texto: t } = await c.fontes.escolher(texto, estilo);
  const linhas = quebrar([{ texto: t, font, tamanho: 9, elevacao: 0 }], { primeira: larg, demais: larg }, c.fontes.medir, 9);
  return [espaco(6), ...itensDeLinhas(linhas, { recuos: [0], larg: [larg], alinha: 'esquerda', manter: false }), espaco(6)];
}

async function figura(b: Figura, larg: number, c: ContextoItens): Promise<Item[]> {
  const img: ImagemDoc | undefined = c.imagens.get(b.imagem);
  if (!img || !(img.largura > 0) || !(img.altura > 0)) { c.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return []; }
  const w0 = num(b.largura, 0) > 0 ? b.largura : img.largura * 0.75;
  const h0 = num(b.altura, 0) > 0 ? b.altura : img.altura * 0.75;
  const s = Math.min(1, larg / w0, Math.max(1, c.alturaMax) / h0);
  if (s < 1) c.ctx.aviso('IMAGEM_REDUZIDA');
  return [{ k: 'imagem', altura: h0 * s, largura: w0 * s, id: b.imagem, recuo: 0, larg, manter: false }, espaco(6)];
}

/** Tabela → ItemTabela. Larguras normalizadas à área; célula com colunas > 1 soma as larguras que cobre. */
async function tabela(t: Tabela, base: Base, larg: number, c: ContextoItens): Promise<ItemTabela> {
  const linhasIn = Array.isArray(t.linhas) ? t.linhas : [];
  let n = Array.isArray(t.larguras) ? t.larguras.length : 0;
  for (const l of linhasIn) {
    let s = 0;
    for (const cel of l) s += Math.max(1, Math.floor(num(cel.colunas, 1)));
    n = Math.max(n, s);
  }
  n = Math.min(n, 200);
  if (n === 0) return { k: 'tabela', altura: 0, manter: false, linhas: [], larguras: [], larg };
  const dadas = Array.from({ length: n }, (_, i) => (Array.isArray(t.larguras) && num(t.larguras[i], 0) > 0 ? t.larguras[i] : 0));
  const soma = dadas.reduce((a, b) => a + b, 0);
  const medio = soma > 0 ? soma / dadas.filter(x => x > 0).length : 1;
  const pesos = dadas.map(x => (x > 0 ? x : medio));
  const total = pesos.reduce((a, b) => a + b, 0);
  const larguras = pesos.map(w => Math.max(12, (larg * w) / total));
  const posicoes: number[] = [];
  let acc = 0;
  for (const w of larguras) { posicoes.push(acc); acc += w; }
  const cabecalhoN = Math.max(0, Math.floor(num(t.cabecalho, 0)));
  const linhas: LinhaTabela[] = [];
  for (let r = 0; r < linhasIn.length; r++) {
    const celulas: CelulaItens[] = [];
    let col = 0;
    for (const cel of linhasIn[r] as Celula[]) {
      if (col >= n) break;
      const span = Math.min(n - col, Math.max(1, Math.floor(num(cel.colunas, 1))));
      let cw = 0;
      for (let k = col; k < col + span; k++) cw += larguras[k];
      const areaCel = Math.max(1, cw - 2 * PAD_CELULA);
      const itens: Item[] = [];
      for (const b of cel.blocos ?? []) {
        itens.push(...await blocoParaItens(b, base, areaCel, { ...c, emCelula: true, alturaMax: Math.max(1, c.alturaMax - 2 * PAD_CELULA) }));
      }
      celulas.push({ x: posicoes[col], largura: cw, itens, fundo: cel.fundo });
      col += span;
    }
    linhas.push({ celulas, cabecalho: r < cabecalhoN });
  }
  return { k: 'tabela', altura: 0, manter: false, linhas, larguras, larg };
}

/** Um bloco do modelo → itens, na largura `larg` (já descontado o recuo do contêiner). */
export async function blocoParaItens(b: Bloco, base: Base, larg: number, c: ContextoItens): Promise<Item[]> {
  const area = Math.max(10, larg);
  switch (b.tipo) {
    case 'p': {
      if (b.papel === 'legenda') return paragrafo(b, { ...base, tamanho: 9, italico: true }, area, c);
      return paragrafo(b, base, area, c);
    }
    case 'titulo': return titulo(b, base, area, c);
    case 'lista': return lista(b, base, area, c);
    case 'codigo': return codigo(b, area, c);
    case 'imagem': return figura(b, area, c);
    case 'quebra-pagina': return c.emCelula ? [] : [{ k: 'quebra', altura: 0, manter: false }];
    case 'tabela': {
      if (!c.emCelula) return [espaco(6), await tabela(b, base, area, c), espaco(6)];
      const out: Item[] = [];
      for (const linha of textoDoBloco(b).split('\n')) {
        if (linha.trim() !== '') out.push(...await paragrafo({ tipo: 'p', trechos: [{ texto: linha }], depois: 0 }, base, area, c));
      }
      return out;
    }
    default: return [];
  }
}
