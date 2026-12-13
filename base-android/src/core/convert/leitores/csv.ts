/**
 * Fase C (C09, Tito): leitor de CSV → DocModel de forma 'planilha' (uma aba). Próprio, sem biblioteca. RODA NO WORKER.
 *
 * - Separador `;`, `,` ou TAB, detectado pelas primeiras linhas (o que dá o mesmo número de campos em mais linhas;
 *   sem empate claro, `;`). A busca do separador é só fora das aspas.
 * - Aspas: campo entre aspas pode ter separador, quebra de linha e `""` (aspas escapadas).
 * - Texto: BOM UTF-8 sai; UTF-16 com BOM é aceito; UTF-8 estrito, senão Windows-1252.
 * - Número e data pela COLUNA inteira (analise/valores.ts). Com `;` (ou TAB) o locale é pt-BR (vírgula decimal).
 *   Com `,` a coluna é lida em en ("1234.56") ou pt-BR ("2,50", "1.234,56"), pelo que a própria coluna mostra;
 *   se a coluna for ambígua ("1.234": 1234 em pt, 1,234 em en), fica texto e o aviso COLUNA_AMBIGUA vai ao usuário.
 * - Apóstrofo de escape do escritor (`'=`, `'+`, `'-`, `'@`) sai: o CSV que o app escreveu volta igual.
 * - Linha em branco é ignorada. Tamanho e células conferidos com `limites.ts` (texto 20 MB, 1 milhão de células).
 */
import type { Ctx, Leitor, OpcoesEntrada } from '../contrato.ts';
import type { Aba, Conteudo, DocModel, Valor } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES, conferirTamanho } from '../limites.ts';
import { reconhecer } from '../formatos.ts';
import { nomeDeAba } from '../adaptar.ts';
import { colunaDeValores, limparTexto } from '../analise/valores.ts';
import { decodificarCp1252 } from './comum-word.ts';

/** Separadores aceitos: ponto e vírgula, vírgula e tabulação. */
export type Separador = ';' | ',' | '\t';
/** Ordem em que os separadores são testados (o empate favorece o primeiro, o ponto e vírgula). */
const CANDIDATOS: Separador[] = [';', ',', '\t'];
/** Quantos registros do começo do texto são usados para escolher o separador. */
const REGISTROS_PARA_DETECTAR = 50;
const REGISTROS_POR_CONFERENCIA = 2000;
/** A cada quantas colunas o leitor confere o cancelamento e cede o processador. */
const COLUNAS_POR_CONFERENCIA = 16;
/** Texto de uma célula: 32 767 caracteres, o limite do Excel. Acima disto o campo não cabe em planilha nenhuma. */
const TETO_CAMPO = 32_767;

/** Lança GRANDE_DEMAIS quando o arquivo passa do teto de células. Centraliza a mensagem para os quatro pontos de conferência. */
const estourou = (): never => { throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.planilhaGrande); };

/** Texto do arquivo: BOM UTF-8 e UTF-16 saem; UTF-8 estrito; senão Windows-1252. */
export function decodificarCsv(b: Uint8Array): string {
  if (b.length >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))) {
    const le = b[0] === 0xff;
    return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(b.subarray(2));
  }
  const semBom = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(semBom);
  } catch {
    return decodificarCp1252(semBom);
  }
}

/**
 * Registros (linhas) de um texto CSV, um a um. Fora das aspas, `sep` separa campos e CR/LF/CRLF separam registros.
 * Os tetos são aplicados DURANTE o parsing: o total de células (dos registros já entregues mais o registro em
 * montagem) passa de `teto`, ou um campo passa de TETO_CAMPO caracteres: lança GRANDE_DEMAIS no push, sem montar o
 * resto da linha (que pode ter milhões de vírgulas).
 */
export function* registros(t: string, sep: Separador, teto: number = LIMITES.planilha.celulas): Generator<string[]> {
  let campo = '', linha: string[] = [], i = 0, aspas = false;
  let total = 0;                                   // células dos registros já entregues (o saldo do teto)
  const n = t.length;
  while (i < n) {
    if (campo.length > TETO_CAMPO) estourou();
    const ch = t[i];
    if (aspas) {
      if (ch === '"') {
        if (t[i + 1] === '"') { campo += '"'; i += 2; continue; }
        aspas = false; i++; continue;
      }
      campo += ch; i++; continue;
    }
    if (ch === '"' && campo === '') { aspas = true; i++; continue; }
    if (ch === sep) { if (total + linha.length + 1 > teto) estourou(); linha.push(campo); campo = ''; i++; continue; }
    if (ch === '\r' || ch === '\n') {
      if (!(linha.length === 0 && campo === '') && total + linha.length + 1 > teto) estourou();
      linha.push(campo); campo = '';
      if (!(linha.length === 1 && linha[0] === '')) { total += linha.length; yield linha; }   // linha em branco não conta
      linha = [];
      i += ch === '\r' && t[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    campo += ch; i++;
  }
  if (campo !== '' || linha.length > 0) {
    if (total + linha.length + 1 > teto || campo.length > TETO_CAMPO) estourou();
    linha.push(campo);
    if (!(linha.length === 1 && linha[0] === '')) { total += linha.length; yield linha; }
  }
}

/** Separador: o que dá mais registros com o mesmo número de campos (mínimo 2). Sem candidato, `;`. Respeita o teto de células. */
export function detectarSeparador(t: string, teto: number = LIMITES.planilha.celulas): Separador {
  let melhor: Separador = ';', pontuacao = 0;
  for (const sep of CANDIDATOS) {
    const contagens = new Map<number, number>();
    let k = 0;
    for (const reg of registros(t, sep, teto)) {
      contagens.set(reg.length, (contagens.get(reg.length) ?? 0) + 1);
      if (++k >= REGISTROS_PARA_DETECTAR) break;
    }
    let qtd = 0;                                       // registros com a contagem de campos mais comum (>= 2)
    for (const [campos, n] of contagens) if (campos >= 2 && n > qtd) qtd = n;
    if (qtd > pontuacao) { pontuacao = qtd; melhor = sep; }
  }
  return melhor;
}

/** O apóstrofo que o escritor põe antes de texto perigoso (fórmula) sai. */
export function desarmar(s: string): string {
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

/** Lê todos os registros conferindo o total de células a cada REGISTROS_POR_CONFERENCIA e cedendo o processador (não trava a tela). */
async function lerRegistros(t: string, sep: Separador, ctx: Ctx): Promise<string[][]> {
  const teto = ctx.limites.planilha.celulas;
  const linhas: string[][] = [];
  let celulas = 0, n = 0;
  for (const reg of registros(t, sep, teto)) {
    celulas += reg.length;
    if (celulas > teto) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.planilhaGrande);
    linhas.push(reg);
    if (++n % REGISTROS_POR_CONFERENCIA === 0) { ctx.conferir(); await ctx.ceder(); }
  }
  return linhas;
}

/**
 * Coluna de um CSV com `,` como separador: o número pode ser en ("2.50", "1,234.56") ou pt-BR ("2,50", "1.234,56").
 * Escolhe pela própria coluna: se só um dos dois locales converte as células, usa esse; se os dois convertem e
 * discordam em algum número (ex.: "1.234", que é 1234 em pt e 1,234 em en), a coluna é ambígua: fica texto e avisa
 * (`ambigua: true`). Sem discordância, vale o locale que converte mais células (empate: en, como antes).
 */
export function valoresDaColunaComVirgula(textos: readonly string[]): { valores: Valor[]; ambigua: boolean } {
  const en = colunaDeValores(textos, 'en');
  const pt = colunaDeValores(textos, 'pt');
  const discordam = en.some((v, i) => v !== null && pt[i] !== null && v.t === 'numero' && pt[i]!.t === 'numero' && v.v !== pt[i]!.v);
  if (discordam) {
    return { ambigua: true, valores: textos.map(t => (limparTexto(t).length === 0 ? null : { t: 'texto', v: t })) };
  }
  const contar = (vs: Valor[]): number => vs.reduce((n, v) => n + (v !== null && v.t !== 'texto' ? 1 : 0), 0);
  return { ambigua: false, valores: contar(pt) > contar(en) ? pt : en };
}

/** Lê o CSV inteiro: decodifica, escolhe o separador, separa os registros, detecta o tipo de cada coluna (número, data ou texto) e monta uma aba. Linhas com menos campos ganham célula vazia. */
export async function lerCsv(bytes: Uint8Array, ctx: Ctx): Promise<DocModel> {
  conferirTamanho('csv', bytes.length);
  const texto = decodificarCsv(bytes);
  const sep = detectarSeparador(texto, ctx.limites.planilha.celulas);
  const brutas = await lerRegistros(texto, sep, ctx);
  const colunas = brutas.reduce((m, l) => Math.max(m, l.length), 0);
  if (brutas.length * colunas > ctx.limites.planilha.celulas) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.planilhaGrande);
  const linhas: Valor[][] = brutas.map(() => new Array<Valor>(colunas).fill(null));
  for (let c = 0; c < colunas; c++) {
    const textos = brutas.map(l => desarmar(l[c] ?? ''));
    if (sep === ',') {
      const r = valoresDaColunaComVirgula(textos);
      if (r.ambigua) ctx.aviso('COLUNA_AMBIGUA');   // pelo ctx: é o que chega ao usuário (nucleo.ts só conta ctx.aviso)
      r.valores.forEach((v, row) => { linhas[row][c] = v; });
    } else {
      colunaDeValores(textos, 'pt').forEach((v, r) => { linhas[r][c] = v; });
    }
    if (c % COLUNAS_POR_CONFERENCIA === COLUNAS_POR_CONFERENCIA - 1) { ctx.conferir(); await ctx.ceder(); }
  }
  const aba: Aba = { nome: nomeDeAba(ctx.nomeBase || 'Planilha', new Set()), linhas };
  const conteudo: Conteudo = { forma: 'planilha', abas: [aba] };
  return { meta: {}, conteudo, imagens: new Map(), avisos: [] };
}

/** Leitor de CSV registrado no roteador de formatos. Reconhece pelo conteúdo e pelo nome do arquivo. */
export const leitor: Leitor = {
  formato: 'csv',
  reconhece: (inicio, nome) => reconhecer(inicio, nome) === 'csv',
  async ler(bytes: Uint8Array, _opcoes: OpcoesEntrada, ctx: Ctx): Promise<DocModel> {
    return lerCsv(bytes, ctx);
  },
};
