/**
 * Fase C (C05, Nina): escritor de CSV. Forma: planilha. Uma aba = um arquivo (`nome - aba.csv`; com uma aba só,
 * `nome.csv`). Separador `;` (padrão brasileiro) ou `,`; UTF-8 com BOM; fim de linha CRLF.
 * Injeção de fórmula: texto que começa com = + - @ (ou tab, LF) ganha uma aspa simples na frente. Número nunca
 * ganha (um -5 continua número). Número com formato da planilha sai como exibido (vírgula decimal, nos dois separadores);
 * sem formato reconhecido, decimal: vírgula com `;`, ponto com `,`.
 */
import type { Ctx, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import type { DocModel, Valor } from '../modelo.ts';
import { dataDeSerie } from '../adaptar.ts';
import { formatarNumero } from '../analise/formatar.ts';
import { ConvertError } from '../erros.ts';
import { Gravacao, cedo, normalizar } from './comum.ts';

/** Início de texto que o Excel e o Calc tratariam como fórmula (= + - @, tab ou quebra de linha). Recebe aspa simples. */
const PERIGOSO = /^[=+\-@\t\n]/;
/** Tamanho máximo do nome de arquivo derivado do nome da aba (80 caracteres, folga para o sistema de arquivos). */
const TAMANHO_MAX_NOME_ARQUIVO = 80;

/**
 * Nome de arquivo a partir do nome da aba, sem repetir (sem limite de 31 caracteres: é nome de arquivo). Como faz:
 * troca os caracteres proibidos em nomes de arquivo por espaço, junta espaços, corta no tamanho máximo e, se já
 * existe, acrescenta " (2)", " (3)"...
 */
function nomeDaAba(nome: string, usados: Set<string>): string {
  const base = nome.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TAMANHO_MAX_NOME_ARQUIVO) || 'Planilha';
  let final = base;
  for (let n = 2; usados.has(final.toLowerCase()); n++) final = `${base} (${n})`;
  usados.add(final.toLowerCase());
  return final;
}

/**
 * Número sem formato da planilha. Como faz: `String(n)` usa ponto decimal; com o separador `;` o ponto vira vírgula
 * (padrão brasileiro). Com `,` como separador, o ponto fica (o campo vai entre aspas se tiver vírgula).
 */
function numero(n: number, sep: string): string {
  if (!Number.isFinite(n)) return '';
  const s = String(n);
  return sep === ';' ? s.replace('.', ',') : s;
}

/** Um valor de célula já pronto para o CSV (com aspas quando preciso). */
export function campoCsv(v: Valor, sep: string): string {
  if (v === null) return '';
  let s: string;
  switch (v.t) {
    case 'texto':
      s = normalizar(v.v);
      if (PERIGOSO.test(s)) s = `'${s}`;
      break;
    // O número sai como a planilha mostra, com `;` e com `,` ("12,5%", "R$ 1.000,00", "1.234,56"; com `,` o campo vai entre
    // aspas, pois o valor tem vírgula). Sem formato reconhecido, sai como antes (ponto decimal com `,`).
    case 'numero': s = formatarNumero(v.v, v.formato, { locale: 'pt', milhar: true }) ?? numero(v.v, sep); break;
    case 'data': s = dataDeSerie(v.v); break;
    case 'logico': s = v.v ? 'VERDADEIRO' : 'FALSO'; break;
  }
  if (s.includes(sep) || s.includes('"') || s.includes('\n')) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Escritor de CSV. Como faz: uma aba vira um arquivo (com uma aba só, o nome base); cada linha sai com os campos juntos pelo separador escolhido e fim de linha CRLF. Cede o processador a cada linha. */
export const escritor: Escritor = {
  formato: 'csv',
  aceita: ['planilha'],
  async escrever(doc: DocModel, opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
    if (doc.conteudo.forma !== 'planilha') throw new ConvertError('INTERNO');
    const sep = opcoes.separadorCsv === ',' ? ',' : ';';
    const abas = doc.conteudo.abas;
    const usados = new Set<string>();
    for (const aba of abas) {
      const nome = abas.length === 1 ? `${ctx.nomeBase}.csv` : `${ctx.nomeBase} - ${nomeDaAba(aba.nome, usados)}.csv`;
      const g = new Gravacao(saida.arquivo(nome, 'text/csv'), ctx, true);
      let n = 0;
      for (const linha of aba.linhas) {
        await cedo(ctx, ++n);
        await g.s(linha.map(v => campoCsv(v, sep)).join(sep) + '\r\n');
      }
      await g.fechar();
    }
  },
};
