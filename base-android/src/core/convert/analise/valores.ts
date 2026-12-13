/**
 * Fase C (C09, Tito): valores de planilha a partir de TEXTO (números, percentuais, moeda e datas). PURO: roda no worker
 * e no node.
 *
 * Regras (plano seção 3.4): número e data só viram valor quando a COLUNA INTEIRA concorda. Cabeçalho (primeira
 * linha, se for o único texto da coluna) fica como texto e não atrapalha. Número com zero à esquerda (CPF, CEP,
 * código) continua texto. Data só vale se existir no calendário e tiver o formato dd/mm/aaaa (ano de 1900 a 9999).
 *
 * Locale: 'pt' = ponto de milhar e vírgula decimal (1.234,56); 'en' = vírgula de milhar e ponto decimal (1,234.56),
 * usado no CSV separado por vírgula. O valor sai sempre como número (não como texto) para a planilha.
 */
import type { Valor } from '../modelo.ts';
import { dataDeSerie } from '../adaptar.ts';

/** Idioma do número: pt (1.234,56, vírgula decimal) ou en (1,234.56, ponto decimal). */
export type Locale = 'pt' | 'en';

/** Mais que isto e o número não cabe com exatidão num double: fica texto. */
const MAX_DIGITOS = 15;
/** Texto mais comprido que isto nunca é número (evita regex longa em célula de parágrafo). */
const MAX_TAMANHO = 40;

/**
 * Formato de número por idioma. pt: milhar com "." e decimal "," (1.234,56); en: o contrário (1,234.56). Aceita só
 * a forma exata, sem sinal nem espaço, porque o sinal e o espaço são tratados antes (ver limparTexto e numeroDe).
 */
const NUM: Record<Locale, RegExp> = {
  pt: /^(?:0|[1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d*)(?:,\d+)?$/,
  en: /^(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?:\.\d+)?$/,
};
const DATA = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** Espaços finos e NBSP viram espaço; sinal de menos Unicode (U+2212) vira hífen. */
export function limparTexto(s: string): string {
  return s.replace(/[    ]/g, ' ').replace(/−/g, '-').trim();
}

/** Número lido: o valor, quantas casas decimais tinha no texto e se veio com separador de milhar (para a planilha repetir a mesma forma). */
interface Numero { v: number; decimais: number; agrupado: boolean }

/** Número nesse locale (sem sinal de % nem moeda). `null` se não for um número limpo. */
function numeroDe(corpo: string, loc: Locale): Numero | null {
  if (corpo.length === 0 || corpo.length > MAX_TAMANHO) return null;
  const sinal = corpo.startsWith('-') || corpo.startsWith('+') ? corpo[0] : '';
  const sem = sinal ? corpo.slice(1) : corpo;
  if (!NUM[loc].test(sem)) return null;
  const digitos = sem.replace(/\D/g, '').length;
  if (digitos > MAX_DIGITOS) return null;
  const sepDec = loc === 'pt' ? ',' : '.';
  const sepMil = loc === 'pt' ? '.' : ',';
  const [inteiro, frac = ''] = sem.split(sepDec);
  const normal = inteiro.split(sepMil).join('') + (frac ? '.' + frac : '');
  let v = Number(sinal + normal);
  if (!Number.isFinite(v)) return null;
  if (v === 0) v = 0;                                   // -0 vira 0
  return { v, decimais: frac.length, agrupado: inteiro.includes(sepMil) };
}

/** Serial de planilha (dias desde 1899-12-30) para dd/mm/aaaa, se a data existir de verdade. */
function dataDe(s: string): Valor | null {
  const m = DATA.exec(s);
  if (!m) return null;
  const dia = Number(m[1]), mes = Number(m[2]), ano = Number(m[3]);
  if (ano < 1900 || mes < 1 || mes > 12 || dia < 1) return null;
  if (dia > new Date(Date.UTC(ano, mes, 0)).getUTCDate()) return null;
  const serial = Date.UTC(ano, mes - 1, dia) / 86_400_000 + 25569;
  if (dataDeSerie(serial) !== s) return null;          // confere a ida e volta com dataDeSerie
  return { t: 'data', v: serial, formato: 'dd/mm/yyyy' };
}

/**
 * Um texto como valor de planilha: número, percentual (`12%`), moeda (`R$ 10,00`) ou data. `null` = é texto.
 * Vazio = `null` também (quem chama decide o que é célula vazia).
 */
export function valorDe(bruto: string, loc: Locale = 'pt'): Valor | null {
  const s = limparTexto(bruto);
  if (s.length === 0 || s.length > MAX_TAMANHO) return null;
  const d = dataDe(s);
  if (d) return d;
  if (s.endsWith('%')) {
    const n = numeroDe(s.slice(0, -1).trim(), loc);
    if (!n) return null;
    return { t: 'numero', v: n.v / 100, formato: n.decimais > 0 ? '0.' + '0'.repeat(Math.min(n.decimais, 6)) + '%' : '0%' };
  }
  const moeda = s.startsWith('R$');
  const n = numeroDe(moeda ? s.slice(2).trim() : s, loc);
  if (!n) return null;
  if (moeda) return { t: 'numero', v: n.v, formato: '"R$ "#,##0.00' };
  if (n.decimais > 0) return { t: 'numero', v: n.v, formato: (n.agrupado ? '#,##0.' : '0.') + '0'.repeat(n.decimais) };
  return n.agrupado ? { t: 'numero', v: n.v, formato: '#,##0' } : { t: 'numero', v: n.v };
}

const tipoDe = (v: Valor | null): string | null => (v === null ? null : v.t === 'data' ? 'data' : v.t === 'numero' ? 'numero' : null);

/**
 * Textos de UMA coluna (um por linha, do topo para baixo; '' = célula vazia) → valores da coluna.
 * Converte tudo se as células preenchidas concordam num tipo (número ou data). Se só a primeira linha não converte
 * (cabeçalho), converte o resto. Senão, a coluna inteira fica texto.
 */
export function colunaDeValores(textos: readonly string[], loc: Locale = 'pt'): Valor[] {
  const preenchidas: number[] = [];
  textos.forEach((t, i) => { if (limparTexto(t).length > 0) preenchidas.push(i); });
  const conv = textos.map(t => valorDe(t, loc));
  const tipoDeTodas = (idx: readonly number[]): string | null => {
    if (idx.length === 0) return null;
    const t0 = tipoDe(conv[idx[0]]);
    return t0 !== null && idx.every(i => tipoDe(conv[i]) === t0) ? t0 : null;
  };
  let converter: number[] | null = null;
  if (preenchidas.length > 0 && tipoDeTodas(preenchidas)) converter = preenchidas;
  else if (preenchidas.length > 1 && preenchidas[0] === 0 && conv[0] === null && tipoDeTodas(preenchidas.slice(1))) converter = preenchidas.slice(1);
  return textos.map((t, i) => {
    if (limparTexto(t).length === 0) return null;
    if (converter?.includes(i)) return conv[i];
    return { t: 'texto', v: t };
  });
}
