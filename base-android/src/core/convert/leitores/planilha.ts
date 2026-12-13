/**
 * Fase C (C09, Tito): leitores de planilha binária e ZIP (XLSX, XLS, ODS) → DocModel de forma 'planilha'.
 * Usam o SheetJS CE 0.20.3 (vendor/xlsx-0.20.3.tgz, condições do parecer do Elo: dense, sheetRows, sem fórmulas,
 * sem estilos, sem macros, sem arquivos). RODAM NO WORKER.
 *
 * Ordem, sempre (entrada não confiável):
 *  1. tamanho do arquivo (limites.ts);
 *  2. assinatura: XLSX/ODS começam com PK\x03\x04 (CFB aqui = OOXML cifrado: PROTEGIDO); XLS começa com o CFB;
 *     o SheetJS aceita HTML, SYLK e CSV como planilha, por isso sem a assinatura certa nada passa;
 *  3. pré-varredura (XLSX e ODS): TODA entrada do ZIP é expandida pelo nosso leitor (zip/ler.ts: bytes reais e CRC)
 *     e as partes XML são conferidas (sem DOCTYPE nem ENTITY). Só então o SheetJS é chamado;
 *  4. SheetJS, com `sheetRows` no teto: se cortou uma aba, recusa (não corta em silêncio);
 *  5. grade: linhas × colunas de cada aba conferidas ANTES de montar; soma de todas ≤ 1 milhão de células; até 50 abas.
 *
 * Fórmulas: só o valor em cache é lido (nunca recalculado). Estilo e largura de coluna não são lidos (cellStyles:
 * false, como o parecer manda). Nomes de aba passam por `nomeDeAba`; acesso às abas por hasOwnProperty.
 */
import * as XLSX from 'xlsx';
import type { Ctx, Leitor, FormatoEntrada } from '../contrato.ts';
import type { Aba, Conteudo, DocModel, Valor } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, conferirTamanho } from '../limites.ts';
import { reconhecer } from '../formatos.ts';
import { nomeDeAba } from '../adaptar.ts';
import { abrirZip } from '../zip/ler.ts';

/** Forma mínima que usamos do SheetJS (o resto não é tocado). */
interface CelulaLida { t?: string; v?: unknown; w?: unknown; z?: unknown }
interface FolhaLida { '!ref'?: string; '!fullref'?: string; '!data'?: (CelulaLida | null | undefined)[][]; '!merges'?: { s: { r: number; c: number }; e: { r: number; c: number } }[] }
interface PlanilhaLida { SheetNames: string[]; Sheets: Record<string, FolhaLida> }
/** As funções do SheetJS usadas aqui; injetáveis para o teste provar a ordem (pré-varredura antes da leitura). */
export interface BibliotecaPlanilha {
  read(dados: Uint8Array, opcoes: object): PlanilhaLida;
  decodeRange(ref: string): { s: { r: number; c: number }; e: { r: number; c: number } };
  isDate(formato: string): boolean;
}
/** Biblioteca SheetJS real usada em produção: leitura, intervalo de célula e teste de formato de data. */
export const BIBLIOTECA_SHEETJS: BibliotecaPlanilha = {
  read: (dados, opcoes) => XLSX.read(dados, opcoes as XLSX.ParsingOptions) as PlanilhaLida,
  decodeRange: ref => XLSX.utils.decode_range(ref),
  isDate: formato => XLSX.SSF.is_date(formato),
};

/** Formatos de planilha que este módulo lê. */
export type FormatoPlanilha = Extract<FormatoEntrada, 'xlsx' | 'xls' | 'ods'>;
/** Assinatura do ZIP ("PK\x03\x04"): xlsx e ods são ZIP por dentro. */
const ZIP = [0x50, 0x4b, 0x03, 0x04];
/** Assinatura do contêiner OLE (CFB): é o formato do .xls antigo e também o de arquivo cifrado. */
const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** Mesclagens lidas por aba, no máximo. O que passa disso é ignorado, para um arquivo hostil não gerar lista sem fim. */
const MAX_MESCLAS = 10_000;
/** A cada quantas entradas do ZIP a pré-varredura cede o processador. */
const ENTRADAS_POR_CEDER = 50;
/** A cada quantas linhas da aba a montagem confere o cancelamento e cede o processador. */
const LINHAS_POR_CEDER = 2000;

/** Lança INVALIDO com a frase de estrutura. Por devolver `never`, serve dentro de expressões (ex.: `x ?? invalido()`). */
const invalido = (): never => { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); };
/** Lança GRANDE_DEMAIS quando a planilha passa de um teto (abas, células ou aba cortada pelo sheetRows). */
const grande = (): never => { throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.planilhaGrande); };
/** Diz se os primeiros bytes são a assinatura dada. Usado para o tipo de contêiner antes de ler. */
const comeca = (b: Uint8Array, sig: readonly number[]): boolean => b.length >= sig.length && sig.every((v, i) => b[i] === v);

/** Procura um texto ASCII nos bytes (sem decodificar o arquivo inteiro). */
function contemAscii(b: Uint8Array, texto: string): boolean {
  const agulha = Array.from(texto, ch => ch.charCodeAt(0));
  const primeiro = agulha[0];
  for (let i = 0; i + agulha.length <= b.length; i++) {
    if (b[i] !== primeiro) continue;
    let k = 1;
    while (k < agulha.length && b[i + k] === agulha[k]) k++;
    if (k === agulha.length) return true;
  }
  return false;
}

/** Expande todas as entradas do ZIP pelo nosso leitor (bytes reais e CRC) e recusa declarações perigosas nas partes XML. */
async function preVarrer(bytes: Uint8Array, ctx: Ctx): Promise<void> {
  const zip = abrirZip(bytes, ctx.limites.zip);
  let n = 0;
  for (const e of zip.entradas) {
    if (e.pasta) continue;
    const dados = zip.ler(e.nome, { conferir: () => ctx.conferir() });
    if (/\.(xml|rels)$/i.test(e.nome) && (contemAscii(dados, '<!DOCTYPE') || contemAscii(dados, '<!ENTITY'))) invalido();
    if (++n % ENTRADAS_POR_CEDER === 0) await ctx.ceder();
  }
}

/** Valor de uma célula lida (valor em cache; formato numérico diz se é data). */
export function valorDeCelula(c: CelulaLida | null | undefined, isDate: (f: string) => boolean): Valor {
  if (!c) return null;
  switch (c.t) {
    case 's': {
      const v = typeof c.v === 'string' ? c.v : String(c.v ?? '');
      return v === '' ? null : { t: 'texto', v };
    }
    case 'n': {
      if (typeof c.v !== 'number' || !Number.isFinite(c.v)) return null;
      const fmt = typeof c.z === 'string' && c.z !== 'General' ? c.z : undefined;
      if (fmt && isDate(fmt)) return { t: 'data', v: c.v, formato: fmt };
      return fmt ? { t: 'numero', v: c.v, formato: fmt } : { t: 'numero', v: c.v };
    }
    case 'b': return { t: 'logico', v: c.v === true };
    case 'e': return typeof c.w === 'string' && c.w !== '' ? { t: 'texto', v: c.w } : null;
    default: return null;
  }
}

/** Lê o arquivo (já conferido) e devolve o DocModel. Toda falha da biblioteca vira INVALIDO, sem a mensagem dela. */
export async function lerPlanilha(bytes: Uint8Array, formato: FormatoPlanilha, ctx: Ctx, bib: BibliotecaPlanilha = BIBLIOTECA_SHEETJS): Promise<DocModel> {
  conferirTamanho(formato, bytes.length);
  if (formato === 'xls') {
    if (!comeca(bytes, CFB)) invalido();
  } else {
    if (comeca(bytes, CFB)) throw new ConvertError('PROTEGIDO');       // OOXML/ODF cifrado vem como contêiner CFB
    if (!comeca(bytes, ZIP)) invalido();
    await preVarrer(bytes, ctx);                                       // antes de qualquer leitura do SheetJS
  }
  const limites = ctx.limites.planilha;
  let lida: PlanilhaLida;
  try {
    // cellNF: guarda só o código do formato de número (é o que diz se uma célula é data); estilos continuam fora
    lida = bib.read(bytes, {
      type: 'array', dense: true, sheetRows: limites.celulas,
      cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false, cellText: false, cellNF: true,
    });
  } catch (e) {
    if (e instanceof RangeError) throw new ConvertError('SEM_MEMORIA');
    throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
  }
  if (!lida || typeof lida.Sheets !== 'object' || lida.Sheets === null) invalido();
  const nomes = Array.isArray(lida.SheetNames) ? lida.SheetNames : invalido();
  if (nomes.length === 0) invalido();
  if (nomes.length > limites.abas) grande();

  const abas: Aba[] = [];
  const usados = new Set<string>();
  let total = 0;
  for (const nomeBruto of nomes) {
    if (typeof nomeBruto !== 'string') invalido();
    // SheetJS guarda uma aba chamada "__proto__" como PROTÓTIPO de Sheets (não é propriedade própria). Lemos esse
    // objeto só para isso e renomeamos a aba: nada é gravado em protótipo nenhum.
    const ehProto = nomeBruto === '__proto__';
    const folha: FolhaLida = ehProto ? folhaDoProto(lida.Sheets) : (Object.prototype.hasOwnProperty.call(lida.Sheets, nomeBruto) ? lida.Sheets[nomeBruto] : invalido());
    if (!folha || typeof folha !== 'object') invalido();
    if (folha['!fullref']) grande();                                  // o sheetRows cortou a aba
    const ref = folha['!ref'];
    const nomeFinal = nomeDeAba(ehProto ? '_proto_' : nomeBruto, usados);
    if (!ref) { abas.push({ nome: nomeFinal, linhas: [] }); continue; }
    const r = bib.decodeRange(ref);
    const linhasN = r.e.r - r.s.r + 1, colunasN = r.e.c - r.s.c + 1;
    if (!(linhasN >= 1 && colunasN >= 1)) invalido();
    const grade = linhasN * colunasN;                                 // conferido antes de montar a matriz
    total += grade;
    if (total > limites.celulas) grande();
    const dados = folha['!data'];
    if (!Array.isArray(dados)) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
    const linhas: Valor[][] = [];
    for (let i = 0; i < linhasN; i++) {
      const origem = dados[r.s.r + i];
      const linha = new Array<Valor>(colunasN).fill(null);
      if (Array.isArray(origem)) for (let j = 0; j < colunasN; j++) linha[j] = valorDeCelula(origem[r.s.c + j], bib.isDate);
      linhas.push(linha);
      if (i % LINHAS_POR_CEDER === LINHAS_POR_CEDER - 1) { ctx.conferir(); await ctx.ceder(); }
    }
    const aba: Aba = { nome: nomeFinal, linhas };
    const mesclas = mesclasDaAba(folha['!merges'], r, linhasN, colunasN);
    if (mesclas.length) aba.mesclas = mesclas;
    abas.push(aba);
  }
  const conteudo: Conteudo = { forma: 'planilha', abas };
  return { meta: {}, conteudo, imagens: new Map(), avisos: [] };
}

/** Aba chamada "__proto__": o SheetJS a pôs como protótipo do mapa de abas. Qualquer outro protótipo é recusado. */
function folhaDoProto(sheets: object): FolhaLida {
  const p: unknown = Object.getPrototypeOf(sheets);
  if (!p || p === Object.prototype || typeof p !== 'object') invalido();
  return p as FolhaLida;
}

/** Mesclagens da aba, recortadas à grade lida (relativas ao canto da aba). */
function mesclasDaAba(
  merges: FolhaLida['!merges'], r: { s: { r: number; c: number } }, linhasN: number, colunasN: number,
): NonNullable<Aba['mesclas']> {
  const saida: NonNullable<Aba['mesclas']> = [];
  for (const m of (merges ?? []).slice(0, MAX_MESCLAS)) {
    const l = m.s.r - r.s.r, c = m.s.c - r.s.c;
    if (l < 0 || c < 0 || l >= linhasN || c >= colunasN) continue;
    const linhas = Math.min(m.e.r - m.s.r + 1, linhasN - l), colunas = Math.min(m.e.c - m.s.c + 1, colunasN - c);
    if (linhas * colunas > 1) saida.push({ l, c, linhas, colunas });
  }
  return saida;
}

/** Monta o leitor de um formato. Reconhece pelo conteúdo e pelo nome e delega a lerPlanilha. */
function fabricar(formato: FormatoPlanilha): Leitor {
  return {
    formato,
    reconhece: (inicio, nome) => reconhecer(inicio, nome) === formato,
    async ler(bytes, _opcoes, ctx) { return lerPlanilha(bytes, formato, ctx); },
  };
}

/** Leitor de .xlsx. */
export const leitorXlsx: Leitor = fabricar('xlsx');
/** Leitor de .xls (formato binário antigo). */
export const leitorXls: Leitor = fabricar('xls');
/** Leitor de .ods (planilha do OpenDocument). */
export const leitorOds: Leitor = fabricar('ods');

