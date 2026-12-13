/**
 * Fase C (C05, Nina): escritor de RTF (1.9, cp1252 com \uN para o resto). Forma: fluxo.
 * Texto: \ { } escapados; quebras de linha viram \line; acentos e símbolos viram \uN? (N com sinal, para a
 * faixa acima de 32767). Estilos: negrito, itálico, sublinhado, riscado, sobrescrito, subíndice, tamanho e
 * fonte (sans, serifa, mono). Cabeçalho e rodapé viram {\header} e {\footer}. Imagens em \pict (PNG ou JPEG).
 * Links viram campos HYPERLINK. Cor é ignorada na V1 (o texto sai preto, como na leitura do PDF).
 */
import type { Ctx, Escritor, OpcoesSaida, Saida, Trecho } from '../contrato.ts';
import { linkSeguro } from '../contrato.ts';
import type { Bloco, DocModel, Pagina, Tabela } from '../modelo.ts';
import { PAGINA_A4 } from '../modelo.ts';
import { textoDoBloco } from '../adaptar.ts';
import { Gravacao, cedo, emLinha, fluxoDe, normalizar, papeis, passo, tituloDoc } from './comum.ts';
import type { Papeis } from './comum.ts';
import { arvoreDeItens } from './comum.ts';
import type { NoItem } from './comum.ts';

/** Tamanho de fonte (pt) de cada nível de título, do 1 ao 6. */
const TAMANHO_TITULO = [18, 15, 13, 12, 11, 11];
/** Níveis de título aceitos pelo RTF (1 a 6). */
const NIVEIS_DE_TITULO = 6;
/** Número da fonte na tabela de fontes do RTF (fonte 0 sans, 1 serifa, 2 mono). */
const FONTE: Record<string, number> = { 'sem-serifa': 0, serifa: 1, mono: 2 };
/** Controle RTF de alinhamento de parágrafo (\ql, \qc, \qr, \qj). */
const ALINHA: Record<string, string> = { esquerda: '\\ql', centro: '\\qc', direita: '\\qr', justificado: '\\qj' };
/** Tabela de 256 pares hexadecimais, para gravar imagens em \pict sem formatar byte a byte. */
const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
/** Twips por ponto (o RTF mede em twips, 1/20 de ponto). */
const TWIPS_POR_PONTO = 20;
/** Tamanho (bytes) de cada pedaço de imagem gravado em hexadecimal, para não montar uma string enorme de uma vez. */
const PEDACO_HEX = 8192;
/** Recuo de cada nível de lista e recuo da marca (bolinha ou número), em pontos. */
const RECUO_LISTA_PT = 36;
const RECUO_MARCA_PT = 18;
/** Margem padrão (2,5 cm em pontos) e a largura útil mínima e padrão quando a página não dá margem. */
const MARGEM_PADRAO_PT = 70.87;
const UTIL_MINIMA_PT = 100;
const UTIL_PADRAO_PT = 400;
/** Tamanho de fonte padrão do documento (\deffs, em meios pontos: 22 = 11 pt). */
const TAMANHO_PADRAO_RTF = 22;
/** Margem interna das células de tabela (\trgaph, em twips). */
const MARGEM_CELULA_TW = 108;
/** Limites do tamanho de fonte em \fs (em meios pontos): entre 1 pt e 200 pt. */
const FS_MINIMO = 2;
const FS_MAXIMO = 400;

/** Medida em pontos para twips (ver TWIPS_POR_PONTO). Valor inválido vira 0. */
const tw = (pt: number): number => Math.round((Number.isFinite(pt) ? pt : 0) * TWIPS_POR_PONTO);

/** Texto para dentro do RTF: escapa \ { }, troca quebras e tabulações e põe \uN para o que não é ASCII. */
export function rtfTexto(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x5c || c === 0x7b || c === 0x7d) out += '\\' + s[i];
    else if (c === 0x0a) out += '\\line ';
    else if (c === 0x09) out += '\\tab ';
    else if (c < 0x20) continue;
    else if (c < 0x80) out += s[i];
    else out += `\\u${c > 0x7fff ? c - 0x10000 : c}?`;
  }
  return out;
}

/** Endereço dentro do campo HYPERLINK: troca barra, chaves e aspas por %XX, para não fechar o campo sem querer. */
function rtfUrl(u: string): string {
  return u.replace(/\\/g, '%5C').replace(/\{/g, '%7B').replace(/\}/g, '%7D').replace(/"/g, '%22');
}

/** Trechos → RTF. `base`: controles que valem para todos (títulos em negrito, por exemplo). */
export function rtfRuns(trechos: Trecho[], base = ''): string {
  let out = '';
  for (const t of trechos) {
    const texto = normalizar(t.texto);
    if (!texto) continue;
    let ctrl = base;
    if (t.negrito) ctrl += '\\b';
    if (t.italico) ctrl += '\\i';
    if (t.sublinhado) ctrl += '\\ul';
    if (t.riscado) ctrl += '\\strike';
    if (t.sobrescrito) ctrl += '\\super';
    if (t.subscrito) ctrl += '\\sub';
    if (t.tamanho && Number.isFinite(t.tamanho)) ctrl += `\\fs${Math.min(FS_MAXIMO, Math.max(FS_MINIMO, Math.round(t.tamanho * 2)))}`;
    ctrl += `\\f${FONTE[t.familia ?? 'sem-serifa'] ?? 0}`;
    const corpo = rtfTexto(texto);
    const url = linkSeguro(t.link);
    if (url) out += `{\\field{\\*\\fldinst{HYPERLINK "${rtfUrl(url)}"}}{\\fldrslt{${ctrl}\\ul ${corpo}}}}`;
    else out += `{${ctrl} ${corpo}}`;
  }
  return out;
}

/** Texto de um bloco numa linha RTF (para itens de lista e células). */
function linhaRtf(b: Bloco, base = ''): string {
  if (b.tipo === 'p' || b.tipo === 'titulo') return rtfRuns(b.trechos, base);
  return rtfTexto(emLinha(textoDoBloco(b)));
}

/** Bytes em hexadecimal, em pedaços de PEDACO_HEX bytes (cada pedaço termina com quebra de linha). */
function hexoEm(bytes: Uint8Array): string[] {
  const partes: string[] = [];
  for (let i = 0; i < bytes.length; i += PEDACO_HEX) {
    let s = '';
    const fim = Math.min(bytes.length, i + PEDACO_HEX);
    for (let j = i; j < fim; j++) s += HEX[bytes[j]];
    partes.push(s + '\n');
  }
  return partes;
}

/** Escreve uma lista em RTF. Como faz: cada item é um parágrafo com recuo pelo nível (RECUO_LISTA_PT por nível) e marca (bolinha ou número com tabulação); o conteúdo do item é a linha de texto; filhos vêm depois, um nível mais fundo. */
async function listaRtf(g: Gravacao, nos: NoItem[], ordenada: boolean, nivel: number, ctx: Ctx): Promise<void> {
  let k = 0;
  for (const no of nos) {
    await cedo(ctx, ++k);
    const marca = ordenada ? `${k}.\\tab ` : '\\bullet\\tab ';
    const conteudo = no.blocos.map(b => linhaRtf(b)).filter(Boolean).join('\\line ');
    await g.s(`\\pard\\plain\\li${tw(RECUO_LISTA_PT * (nivel + 1))}\\fi-${tw(RECUO_MARCA_PT)} ${marca}${conteudo}\\par\n`);
    if (no.filhos.length) await listaRtf(g, no.filhos, ordenada, nivel + 1, ctx);
  }
}

/** Escreve uma tabela em RTF. Como faz: as larguras pedidas (ou iguais) são somadas e, se passarem da largura útil, reduzidas na mesma proporção; cada linha define as bordas e as posições de corte das colunas (cellx), e depois as células. A linha que o modelo marca como cabeçalho sai em negrito. */
async function tabelaRtf(g: Gravacao, t: Tabela, util: number, ctx: Ctx): Promise<void> {
  const cols = t.linhas.reduce((m, l) => Math.max(m, l.length), 0);
  if (cols === 0) return;
  const pedidas = t.larguras && t.larguras.length >= cols && t.larguras.slice(0, cols).every(v => v > 0) ? t.larguras.slice(0, cols) : null;
  const pesos = pedidas ?? Array.from({ length: cols }, () => util / cols);
  const total = pesos.reduce((s, v) => s + v, 0);
  const k = total > util ? util / total : 1;
  let r = 0;
  for (const linha of t.linhas) {
    await cedo(ctx, ++r);
    let defs = '';
    let acc = 0;
    for (let j = 0; j < cols; j++) {
      acc += tw(pesos[j] * k);
      defs += `\\clbrdrt\\brdrs\\clbrdrl\\brdrs\\clbrdrb\\brdrs\\clbrdrr\\brdrs\\cellx${acc}`;   // bordas finas nos 4 lados
    }
    const base = t.cabecalho === r - 1 ? '\\b' : '';   // a primeira linha vira cabeçalho em negrito
    let celulas = '';
    for (let j = 0; j < cols; j++) {
      const cel = linha[j];
      const conteudo = cel ? cel.blocos.map(b => linhaRtf(b, base)).filter(Boolean).join('\\line ') : '';
      celulas += `\\pard\\intbl\\plain ${conteudo}\\cell `;
    }
    await g.s(`\\trowd\\trgaph${MARGEM_CELULA_TW}\\trleft0${defs}\n${celulas}\\row\n`);
  }
}

/** Escreve os blocos do corpo em RTF. Como faz: cada tipo de bloco tem o seu controle (parágrafo com alinhamento e recuos, título com negrito e tamanho por nível, código em fonte mono, imagem em \pict com o tamanho em twips, quebra de página em \page). Informa o progresso a cada bloco. */
async function blocosRtf(g: Gravacao, blocos: Bloco[], ctx: Ctx, doc: DocModel, util: number): Promise<void> {
  let feito = 0;
  for (const b of blocos) {
    await passo(ctx, ++feito, blocos.length);
    switch (b.tipo) {
      case 'p': {
        const runs = rtfRuns(b.trechos);
        if (!runs) break;
        const alinha = b.alinhamento ? ALINHA[b.alinhamento] : '';
        const esq = b.recuo?.esquerda ? `\\li${tw(b.recuo.esquerda)}` : '';
        const pri = b.recuo?.primeira ? `\\fi${tw(b.recuo.primeira)}` : '';
        const antes = b.antes ? `\\sb${tw(b.antes)}` : '';
        const depois = b.depois ? `\\sa${tw(b.depois)}` : '';
        await g.s(`\\pard\\plain${alinha}${esq}${pri}${antes}${depois} ${runs}\\par\n`);
        break;
      }
      case 'titulo': {
        const n = Math.min(NIVEIS_DE_TITULO, Math.max(1, b.nivel));
        const runs = rtfRuns(b.trechos, `\\b\\fs${TAMANHO_TITULO[n - 1] * 2}`);
        if (runs) await g.s(`\\pard\\plain\\keepn\\sb240\\sa120${b.alinhamento ? ALINHA[b.alinhamento] : ''} ${runs}\\par\n`);
        break;
      }
      case 'lista':
        await listaRtf(g, arvoreDeItens(b.itens), b.ordenada, 0, ctx);
        break;
      case 'tabela':
        await tabelaRtf(g, b, util, ctx);
        await g.s('\\pard\\plain\\par\n');
        break;
      case 'codigo':
        await g.s(`\\pard\\plain\\f2\\fs20 ${rtfTexto(normalizar(b.texto))}\\par\n`);
        break;
      case 'imagem': {
        const img = doc.imagens.get(b.imagem);
        if (!img) break;
        const tipo = img.mime === 'image/png' ? 'pngblip' : 'jpegblip';
        const wg = tw(b.largura > 0 ? b.largura : img.largura * 0.75);
        const hg = tw(b.altura > 0 ? b.altura : img.altura * 0.75);
        await g.s(`\\pard\\plain {\\pict\\${tipo}\\picw${img.largura}\\pich${img.altura}\\picwgoal${wg}\\pichgoal${hg}\n`);
        for (const parte of hexoEm(img.bytes)) await g.s(parte);
        await g.s('}\\par\n');
        break;
      }
      case 'quebra-pagina':
        await g.s('\\page\n');
        break;
    }
  }
}

/**
 * Largura útil da página (entre as margens), usada para a largura das tabelas. Como faz: subtrai as margens da largura;
 * se sobrar menos de UTIL_MINIMA_PT (página sem margem ou estranha), usa UTIL_PADRAO_PT.
 */
function utilDaPagina(p: Pagina): number {
  const m = p.margem;
  const u = p.largura - (m ? m.esquerda + m.direita : 2 * MARGEM_PADRAO_PT);
  return u > UTIL_MINIMA_PT ? u : UTIL_PADRAO_PT;
}

/** Escritor de RTF. Como faz: escreve o cabeçalho do arquivo (fontes, título, papel e margens), depois cabeçalho e rodapé, os blocos e fecha a chave. */
export const escritor: Escritor = {
  formato: 'rtf',
  aceita: ['fluxo'],
  async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    const { pagina, blocos } = fluxoDe(doc);
    const pg = pagina ?? PAGINA_A4;
    const m = pg.margem ?? PAGINA_A4.margem ?? { cima: MARGEM_PADRAO_PT, direita: MARGEM_PADRAO_PT, baixo: MARGEM_PADRAO_PT, esquerda: MARGEM_PADRAO_PT };
    const destino: Papeis = { cabecalho: [], rodape: [] };
    const corpo = papeis(blocos, null, destino);
    const g = new Gravacao(saida.arquivo(`${ctx.nomeBase}.rtf`, 'application/rtf'), ctx);
    await g.s('{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\\deflang1046\n'
      + '{\\fonttbl{\\f0\\fswiss Arial;}{\\f1\\froman Times New Roman;}{\\f2\\fmodern Courier New;}}\n'
      + `{\\info{\\title ${rtfTexto(tituloDoc(doc, ctx))}}}\n`
      + `\\paperw${tw(pg.largura)}\\paperh${tw(pg.altura)}\\margl${tw(m.esquerda)}\\margr${tw(m.direita)}\\margt${tw(m.cima)}\\margb${tw(m.baixo)}\\deffs${TAMANHO_PADRAO_RTF}\n`);
    if (destino.cabecalho.length) {
      await g.s('{\\header ' + destino.cabecalho.map(t => `\\pard\\plain\\qc\\fs18 ${rtfTexto(t)}\\par `).join('') + '}\n');
    }
    if (destino.rodape.length) {
      await g.s('{\\footer ' + destino.rodape.map(t => `\\pard\\plain\\qc\\fs18 ${rtfTexto(t)}\\par `).join('') + '}\n');
    }
    await blocosRtf(g, corpo, ctx, doc, utilDaPagina(pg));
    await g.s('}');
    await g.fechar();
  },
};
