/**
 * Fase C (C08, Lia): base comum dos escritores de apresentação (PPTX e ODP, forma 'fixo'). Puro: roda no worker e no node.
 *
 *  - Cada página vira um slide: a imagem da página (sem texto) como fundo, as imagens postas e, por cima, as caixas
 *    de texto editáveis. Este módulo só NORMALIZA o modelo (coordenadas em pt, fontes, cores, links); quem escreve o
 *    XML são pptx.ts e odp.ts.
 *  - Tamanhos: `encaixe` põe uma página de outro tamanho dentro de um alvo com escala uniforme, centralizada
 *    (o PPTX tem um tamanho só, o da primeira página). A escala vale também para as fontes.
 *  - Limite: 72 pt a 4 032 pt por lado (1 a 56 polegadas, o máximo do PowerPoint). Fora disso, o valor é limitado.
 *  - Caixa girada sai reta, com aviso CONTEUDO_NAO_SUPORTADO (mesma regra do DOCX).
 *  - Texto e links: `linkSeguro` (só http, https, mailto); o resto vira texto puro.
 */
import type { Ctx } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import type { DocModel, Familia, ImagemDoc, Pagina, PaginaFixa, RGB, Trecho } from '../modelo.ts';

/** Menor e maior lado de slide aceito, em pontos (1 a 56 polegadas, o máximo do PowerPoint). */
export const SLIDE_MIN_PT = 72;
export const SLIDE_MAX_PT = 4032;
/** Tamanho de fonte (pt) quando o trecho não informa. */
export const TAMANHO_PADRAO_PT = 11;
/** Coordenada máxima (módulo) aceita para posição e tamanho de qualquer elemento, em pontos. */
const COORD_MAX_PT = 5000;
/** Tamanho padrão de página quando a página não informa um: A4 em pontos (210 × 297 mm). */
const A4_LARGURA_PT = 595.28;
const A4_ALTURA_PT = 841.89;
/** Pontos por polegada e centímetros por polegada, para converter para o ODF (que usa cm). */
const PONTOS_POR_POLEGADA = 72;
const CM_POR_POLEGADA = 2.54;
/** Maior valor de canal de cor (0 a 255) e o maior tamanho de fonte aceito (pt). */
const MAXIMO_CANAL_COR = 255;
const TAMANHO_MAX_FONTE_PT = 400;

/** Fontes de substituição (as mesmas do DOCX). */
export const FONTES: Record<Familia, string> = { 'sem-serifa': 'Calibri', serifa: 'Times New Roman', mono: 'Courier New' };

/** Número finito limitado a [min, max]; senão o padrão. */
export function numero(v: unknown, min: number, max: number, padrao: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : padrao;
}

/** Largura e altura de uma página, em pontos. */
export interface Dimensoes { largura: number; altura: number }

/** Tamanho da página em pontos, limitado entre SLIDE_MIN_PT e SLIDE_MAX_PT. Sem valor válido, usa A4. */
export function dimensoesDe(p: Pagina): Dimensoes {
  return {
    largura: numero(p.largura, SLIDE_MIN_PT, SLIDE_MAX_PT, A4_LARGURA_PT),
    altura: numero(p.altura, SLIDE_MIN_PT, SLIDE_MAX_PT, A4_ALTURA_PT),
  };
}

/** Pontos → centímetros, com texto pronto para o ODF (ex.: `2.5400cm`). Como faz: pt ÷ 72 = polegadas, × 2,54 = cm, 4 casas. */
export const cmDePt = (pt: number): string => `${(pt * CM_POR_POLEGADA / PONTOS_POR_POLEGADA).toFixed(4)}cm`;

/** Caixa em pontos: canto superior esquerdo (x, y) e tamanho. */
export interface Retangulo { x: number; y: number; largura: number; altura: number }

/** Um trecho já normalizado: tamanho em pt (com a escala aplicada), cor em RRGGBB, fonte pelo nome. */
export interface Run {
  texto: string;
  negrito: boolean; italico: boolean; sublinhado: boolean; riscado: boolean;
  sobrescrito: boolean; subscrito: boolean;
  tamanho: number;
  fonte: string;
  cor: string;
  link?: string;
}

/** Imagem já posicionada na página normalizada, com o seu conteúdo. */
export interface ImagemNorm extends Retangulo { img: ImagemDoc }
/** Caixa de texto normalizada: posição e as linhas, cada uma com seus trechos (Run). */
export interface CaixaNorm extends Retangulo { linhas: Run[][] }
/** Página normalizada: tamanho, imagem de fundo (opcional), imagens e caixas de texto, tudo já na escala do alvo. */
export interface PaginaNorm extends Dimensoes { fundo?: ImagemNorm; imagens: ImagemNorm[]; caixas: CaixaNorm[] }

/** Escala (f) e deslocamento (dx, dy) que colocam uma página dentro do alvo. */
export interface Encaixe { f: number; dx: number; dy: number }

/** Escala uniforme e centralização de uma página dentro do alvo. Sem alvo: identidade. */
export function encaixe(p: Dimensoes, alvo?: Dimensoes): Encaixe {
  if (!alvo) return { f: 1, dx: 0, dy: 0 };
  const f = Math.min(alvo.largura / p.largura, alvo.altura / p.altura);
  return { f, dx: (alvo.largura - p.largura * f) / 2, dy: (alvo.altura - p.altura * f) / 2 };
}

/** Cor (0 a 1 por canal) para RRGGBB em maiúsculas. Sem cor: preto. Canal inválido vira 0. */
function corHex(c: RGB | undefined): string {
  if (!c) return '000000';
  return c.map(v => Math.round(numero(v, 0, 1, 0) * MAXIMO_CANAL_COR).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * Um trecho normalizado (Run). Como faz: escolhe a fonte pela família (sem-serifa se desconhecida), converte as marcas
 * em booleanos, aplica a escala k ao tamanho e valida o link com linkSeguro.
 */
function runDe(t: Trecho, k: number): Run {
  const familia: Familia = t.familia && FONTES[t.familia] ? t.familia : 'sem-serifa';
  return {
    texto: String(t.texto ?? ''),
    negrito: t.negrito === true,
    italico: t.italico === true,
    sublinhado: t.sublinhado === true,
    riscado: t.riscado === true,
    sobrescrito: t.sobrescrito === true,
    subscrito: t.subscrito === true,
    tamanho: numero(t.tamanho, 1, TAMANHO_MAX_FONTE_PT, TAMANHO_PADRAO_PT) * k,
    fonte: FONTES[familia],
    cor: corHex(t.cor),
    link: linkSeguro(t.link),
  };
}

/** Normaliza uma página: coordenadas no alvo (ou identidade), só imagens que existem no modelo. */
function normalizarPagina(doc: DocModel, p: PaginaFixa, indice: number, ctx: Ctx, alvo: Dimensoes | undefined): PaginaNorm {
  const dim = dimensoesDe(p.pagina);
  const e = encaixe(dim, alvo);
  const k = e.f;
  const ret = (x: unknown, y: unknown, w: unknown, h: unknown): Retangulo => ({
    x: e.dx + numero(x, -COORD_MAX_PT, COORD_MAX_PT, 0) * k,
    y: e.dy + numero(y, -COORD_MAX_PT, COORD_MAX_PT, 0) * k,
    largura: numero(w, 0, COORD_MAX_PT, 0) * k,
    altura: numero(h, 0, COORD_MAX_PT, 0) * k,
  });
  const saida: PaginaNorm = { largura: dim.largura, altura: dim.altura, imagens: [], caixas: [] };
  if (alvo) { saida.largura = alvo.largura; saida.altura = alvo.altura; }
  if (p.fundo) {
    const img = doc.imagens.get(p.fundo);
    if (img) saida.fundo = { img, x: e.dx, y: e.dy, largura: dim.largura * k, altura: dim.altura * k };
    else ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice + 1);
  }
  for (const im of p.imagens) {
    const img = doc.imagens.get(im.imagem);
    if (!img) { ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice + 1); continue; }
    saida.imagens.push({ img, ...ret(im.x, im.y, im.largura, im.altura) });
  }
  for (const c of p.caixas) {
    if (c.rotacao !== undefined && c.rotacao !== 0) ctx.aviso('CONTEUDO_NAO_SUPORTADO', indice + 1);
    const linhas = c.linhas.map(l => l.map(t => runDe(t, k)).filter(r => r.texto.length > 0));
    if (!linhas.some(l => l.length > 0)) continue;
    saida.caixas.push({ ...ret(c.x, c.y, c.largura, c.altura), linhas });
  }
  return saida;
}

/** Todas as páginas do modelo fixo, normalizadas. Confere o cancelamento e cede a vez a cada página. */
export async function normalizarPaginas(doc: DocModel, paginas: PaginaFixa[], ctx: Ctx, alvo?: Dimensoes): Promise<PaginaNorm[]> {
  const saida: PaginaNorm[] = [];
  for (let i = 0; i < paginas.length; i++) {
    ctx.conferir();
    saida.push(normalizarPagina(doc, paginas[i], i, ctx, alvo));
    await ctx.ceder();
  }
  return saida;
}

/** Quebras de linha de um trecho: cada pedaço vira uma linha do parágrafo. */
export function partesDoTexto(s: string): string[] {
  return s.split(/\r\n|\r|\n/);
}
