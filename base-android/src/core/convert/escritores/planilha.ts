/**
 * Fase C (C09, Tito): escritores de planilha XLSX, XLS e ODS (SheetJS CE 0.20.3). Forma de entrada: 'planilha'.
 *
 * - Células tipadas: texto como string (`t:'s'`, NUNCA fórmula: a célula nunca recebe `f`); número; data (serial com
 *   formato dd/mm/aaaa ou o do modelo); lógico. Vazio = célula ausente.
 * - Larguras: as do modelo (`larguras`, em pontos, convertidas para caracteres); sem elas, largura pelo texto mais
 *   longo da coluna (8 a 60 caracteres). Mesclagens viram `!merges`.
 * - Texto acima de 32 767 caracteres é cortado (limite de célula do Excel).
 * - XLS (BIFF8): no máximo 65 536 linhas e 256 colunas por aba. O que passa disso vai para abas extras, "Nome (2)",
 *   "Nome (3)"..., em blocos; mesclagens que cruzam o bloco somem.
 * - Sem estilo de cor ou fonte (o SheetJS CE não grava estilo). Sem gráfico, sem imagem.
 */
import * as XLSX from 'xlsx';
import { unzipSync, zipSync } from 'fflate';
import type { ArquivoSaida, Ctx, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import type { Aba, DocModel, Valor } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { nomeDeAba } from '../adaptar.ts';

/** Formatos de planilha que este arquivo grava. */
export type FormatoPlanilhaSaida = 'xlsx' | 'xls' | 'ods';
/** Limite de caracteres de uma célula de texto no Excel; texto maior é cortado. */
const TEXTO_MAX = 32_767;
/** Limites do XLS (BIFF8): linhas e colunas por aba. Acima disso a aba vira blocos (ver abasDoArquivo). */
const XLS_LINHAS = 65_536, XLS_COLUNAS = 256;
/** Tamanho (1 MB) de cada pedaço gravado no arquivo, para não segurar o arquivo inteiro de uma vez. */
const PEDACO = 1024 * 1024;
/** A cada quantas linhas a folha confere cancelamento. */
const LINHAS_POR_CONFERENCIA = 2000;
/** Pontos de largura por caractere (fonte padrão do Excel), para converter a largura do modelo. */
const PONTOS_POR_CARACTERE = 5.25;
/** Largura máxima de coluna aceita pelo Excel, em caracteres. */
const LARGURA_MAXIMA_EXCEL = 255;
/** Limites da largura automática (pelo texto): mínimo de 8 e máximo de 60 caracteres, com 2 de folga. */
const LARGURA_MINIMA_AUTO = 8;
const LARGURA_MAXIMA_AUTO = 60;
const FOLGA_LARGURA_AUTO = 2;
/** Largura assumida para célula numérica ou de data na largura automática. */
const LARGURA_NUMERO_AUTO = 12;
/** Tipos de arquivo por formato: MIME gravado no anexo de saída. */
const MIME: Record<FormatoPlanilhaSaida, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
};
/** Nome do tipo de planilha que o SheetJS usa em cada formato (XLS é o BIFF8 dele). */
const TIPO_SHEETJS: Record<FormatoPlanilhaSaida, 'xlsx' | 'biff8' | 'ods'> = { xlsx: 'xlsx', xls: 'biff8', ods: 'ods' };

/** Célula como o SheetJS espera: tipo (s texto, n número, b lógico), valor e formato de número (z), se houver. */
interface CelulaEscrita { t: 's' | 'n' | 'b'; v: string | number | boolean; z?: string }
/** Folha do SheetJS: endereços de células e as chaves especiais de referência, mesclas e larguras. */
type Folha = Record<string, unknown> & { '!ref'?: string; '!merges'?: unknown[]; '!cols'?: { wch: number }[] };

/**
 * Valor do modelo → célula de escrita (ou `null` para célula vazia). Como faz: texto vazio some; texto acima de
 * TEXTO_MAX é cortado; número sem valor finito some; data sai como número com formato dd/mm/aaaa (ou o do modelo).
 */
export function celulaDe(v: Valor): CelulaEscrita | null {
  if (v === null) return null;
  switch (v.t) {
    case 'texto': return v.v === '' ? null : { t: 's', v: v.v.length > TEXTO_MAX ? v.v.slice(0, TEXTO_MAX) : v.v };
    case 'numero': return Number.isFinite(v.v) ? (v.formato ? { t: 'n', v: v.v, z: v.formato } : { t: 'n', v: v.v }) : null;
    case 'data': return { t: 'n', v: v.v, z: v.formato ?? 'dd/mm/yyyy' };
    case 'logico': return { t: 'b', v: v.v };
  }
}

/** Endereço de célula (A1) a partir de linha e coluna base zero. */
const endereco = (r: number, c: number): string => XLSX.utils.encode_cell({ r, c });

/**
 * Largura em caracteres: a do modelo (pontos ÷ PONTOS_POR_CARACTERE, limitada ao máximo do Excel) ou, sem ela, a do
 * texto mais longo da coluna (número conta como LARGURA_NUMERO_AUTO), entre o mínimo e o máximo automáticos.
 */
function larguraDe(aba: Aba, c: number, linhas: Valor[][]): number {
  const dada = aba.larguras?.[c];
  if (dada && dada > 0) return Math.min(LARGURA_MAXIMA_EXCEL, Math.max(1, Math.round(dada / PONTOS_POR_CARACTERE)));
  let maior = 0;
  for (const l of linhas) {
    const v = l[c];
    if (v && v.t === 'texto') maior = Math.max(maior, v.v.length);
    else if (v) maior = Math.max(maior, LARGURA_NUMERO_AUTO);
  }
  return Math.min(LARGURA_MAXIMA_AUTO, Math.max(LARGURA_MINIMA_AUTO, maior + FOLGA_LARGURA_AUTO));
}

/**
 * Uma folha do SheetJS para o retângulo [r0, r0+linhas) × [c0, c0+colunas) da aba. Como faz: põe cada célula no seu
 * endereço, fixa o alcance (!ref) pela última célula preenchida, converte as mesclagens para o bloco e define as larguras.
 */
function folhaDe(ctx: Ctx, aba: Aba, r0: number, linhas: Valor[][], c0: number, colunas: number, todasLinhas: Valor[][]): Folha {
  const ws: Folha = {};
  let maxR = -1, maxC = -1;
  linhas.forEach((linha, r) => {
    if (r % LINHAS_POR_CONFERENCIA === LINHAS_POR_CONFERENCIA - 1) ctx.conferir();
    for (let c = 0; c < colunas; c++) {
      const cel = celulaDe(linha[c] ?? null);
      if (!cel) continue;
      ws[endereco(r, c)] = cel;
      if (r > maxR) maxR = r;
      if (c > maxC) maxC = c;
    }
  });
  ws['!ref'] = maxR < 0 ? 'A1' : `A1:${endereco(maxR, maxC)}`;
  const merges: unknown[] = [];
  for (const m of aba.mesclas ?? []) {
    const l = m.l - r0, c = m.c - c0;
    if (l < 0 || c < 0 || l + m.linhas > linhas.length || c + m.colunas > colunas) continue;
    if (m.linhas * m.colunas <= 1) continue;
    merges.push({ s: { r: l, c }, e: { r: l + m.linhas - 1, c: c + m.colunas - 1 } });
  }
  if (merges.length) ws['!merges'] = merges;
  const larg: { wch: number }[] = [];
  for (let c = 0; c < colunas; c++) larg.push({ wch: larguraDe(aba, c0 + c, todasLinhas) });
  if (larg.length) ws['!cols'] = larg;
  return ws;
}

/** Abas do modelo → abas do arquivo. Para XLS, uma aba grande vira vários blocos. */
export function abasDoArquivo(abas: readonly Aba[], formato: FormatoPlanilhaSaida, ctx: Ctx): { nome: string; folha: Folha }[] {
  const usados = new Set<string>();
  const saida: { nome: string; folha: Folha }[] = [];
  const vazia = abas.length === 0;
  const lista = vazia ? [{ nome: 'Planilha', linhas: [] as Valor[][] } as Aba] : abas;
  for (const aba of lista) {
    ctx.conferir();
    // SheetJS não guarda uma aba chamada __proto__ (vira o protótipo): o arquivo sairia ilegível
    const nomeAba = aba.nome === '__proto__' ? '_proto_' : aba.nome;
    if (nomeAba !== aba.nome) ctx.aviso('NOME_AJUSTADO');   // o usuário precisa saber que a aba mudou de nome
    const colunas = aba.linhas.reduce((m, l) => Math.max(m, l.length), 0);
    const linhasN = aba.linhas.length;
    const blocosL = formato === 'xls' ? Math.max(1, Math.ceil(linhasN / XLS_LINHAS)) : 1;
    const blocosC = formato === 'xls' ? Math.max(1, Math.ceil(colunas / XLS_COLUNAS)) : 1;
    for (let bl = 0; bl < blocosL; bl++) for (let bc = 0; bc < blocosC; bc++) {
      const k = bl * blocosC + bc;                       // bloco 0 mantém o nome; os demais viram "Nome (2)", "(3)"...
      const r0 = bl * XLS_LINHAS, c0 = bc * XLS_COLUNAS;
      const r1 = formato === 'xls' ? Math.min(linhasN, r0 + XLS_LINHAS) : linhasN;
      const c1 = formato === 'xls' ? Math.min(colunas, c0 + XLS_COLUNAS) : colunas;
      const bloco = aba.linhas.slice(r0, r1).map(l => l.slice(c0, c1));
      const nome = k === 0 ? nomeDeAba(nomeAba, usados) : nomeDeAba(`${nomeAba} (${k + 1})`, usados);
      saida.push({ nome, folha: folhaDe(ctx, aba, r0, bloco, c0, c1 - c0, aba.linhas) });
    }
  }
  return saida;
}

/**
 * Gera o arquivo de planilha de um formato. Como faz: monta o livro do SheetJS (uma folha por aba ou bloco), gera os
 * bytes em memória e grava em pedaços de 1 MB. ODS passa por regravarOds (o ZIP precisa de ordem própria).
 */
async function escrever(doc: DocModel, formato: FormatoPlanilhaSaida, ctx: Ctx, saida: Saida): Promise<void> {
  if (doc.conteudo.forma !== 'planilha') throw new ConvertError('INTERNO');
  const folhas = abasDoArquivo(doc.conteudo.abas, formato, ctx);
  // Sheets sem protótipo: um nome de aba como __proto__ vira chave comum
  const livro = { SheetNames: [], Sheets: Object.create(null) } as XLSX.WorkBook;
  for (const { nome, folha } of folhas) {
    livro.SheetNames.push(nome);
    livro.Sheets[nome] = folha as XLSX.WorkSheet;
    ctx.conferir();
    await ctx.ceder();
  }
  ctx.conferir();
  const bytes = new Uint8Array(XLSX.write(livro, { type: 'array', bookType: TIPO_SHEETJS[formato] }) as ArrayBuffer);
  ctx.gravando?.();
  const arq = saida.arquivo(`${ctx.nomeBase}.${formato}`, MIME[formato]);
  if (formato === 'ods') {
    await regravarOds(bytes, arq, ctx);              // fecha `arq`
    return;
  }
  for (let i = 0; i < bytes.length; i += PEDACO) {
    ctx.conferir();
    await arq.escrever(bytes.subarray(i, Math.min(bytes.length, i + PEDACO)));
  }
  await arq.fechar();
}

/**
 * O SheetJS põe as entradas do ODS em ordem própria (META-INF antes de mimetype). O ODF exige `mimetype` como
 * PRIMEIRA entrada e sem compressão: o ZIP é refeito aqui, em memória (os bytes já estão todos na memória).
 * Não usa o escritor em fluxo (zip/escrever.ts): ele grava a entrada sem compressão com cabeçalho sem tamanho, e o
 * leitor do SheetJS (o do próprio app) não lê esse ODS ("Bad compressed size"). Com zipSync os tamanhos vão certos.
 * Fecha `arq`.
 */
async function regravarOds(bytes: Uint8Array, arq: ArquivoSaida, ctx: Ctx): Promise<void> {
  let entradas: Record<string, Uint8Array>;
  try {
    entradas = unzipSync(bytes);
  } catch {
    throw new ConvertError('INTERNO');
  }
  const mimetype = entradas['mimetype'];
  if (!mimetype) throw new ConvertError('INTERNO');
  const ordem: Record<string, [Uint8Array, { level: 0 | 6 }]> = { mimetype: [mimetype, { level: 0 }] };   // primeira chave
  for (const nome of Object.keys(entradas)) {
    if (nome === 'mimetype') continue;
    ctx.conferir();
    ordem[nome] = [entradas[nome], { level: 6 }];
  }
  ctx.conferir();
  const zip = zipSync(ordem);
  for (let i = 0; i < zip.length; i += PEDACO) {
    ctx.conferir();
    await arq.escrever(zip.subarray(i, Math.min(zip.length, i + PEDACO)));
  }
  await arq.fechar();
}

/** Escritor de um formato de planilha (o registro usa os três exportados abaixo). */
function fabricar(formato: FormatoPlanilhaSaida): Escritor {
  return {
    formato,
    aceita: ['planilha'],
    async escrever(doc: DocModel, _opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
      return escrever(doc, formato, ctx, saida);
    },
  };
}

export const escritorXlsx: Escritor = fabricar('xlsx');
export const escritorXls: Escritor = fabricar('xls');
export const escritorOds: Escritor = fabricar('ods');
