/**
 * Correção do motor (Lia, 11/12/2026), itens 6 e 7 do pedido do Ale: número como aparece na planilha. PURO.
 *
 * Um número com código de formato (porcentagem, moeda, milhar, casas decimais) sai como o Excel mostra: "12,5%",
 * "R$ 1.000,00", "1.234,56". Lê só a PRIMEIRA seção do código (antes do `;`), e só aceita o que entende: dígitos,
 * milhar, casas, `%`, literal entre aspas, `[$R$-416]` (símbolo de moeda) e espaço. Qualquer outra coisa (datas,
 * cor, condição, notação científica) devolve `null`, e quem chama usa o texto de antes. Nunca inventa um formato.
 */

/** Idioma do número: pt (1.234,56, vírgula decimal) ou en (1,234.56, ponto decimal). */
export type Locale = 'pt' | 'en';

/** Opções de formatação: o idioma e se o código pede o separador de milhar. */
export interface OpcoesFormato {
  /** pt: vírgula decimal e ponto de milhar. en: ponto decimal e vírgula de milhar. */
  locale: Locale;
  /** Se o código pede milhar (#,##0), mostra o separador de milhar. Desligado, o número sai sem ele. */
  milhar: boolean;
}

/** Código de formato já lido: texto antes e depois do número (moeda, literais), o padrão numérico, se é porcentagem, se tem milhar e quantas casas decimais. */
interface FormatoLido { prefixo: string; sufixo: string; numero: string; percentual: boolean; agrupado: boolean; casas: number }

/** Lê o código de formato. `null` se for algo que não entendemos. */
export function lerFormato(codigo: string | undefined): FormatoLido | null {
  if (!codigo) return null;
  const primeira = firstSection(codigo);
  let prefixo = '', sufixo = '', numero = '', percentual = false, depoisDoNumero = false;
  let i = 0;
  while (i < primeira.length) {
    const ch = primeira[i];
    if (ch === '"') {
      const fim = primeira.indexOf('"', i + 1);
      if (fim < 0) return null;
      const lit = primeira.slice(i + 1, fim);
      if (numero) depoisDoNumero = true;
      if (depoisDoNumero) sufixo += lit; else prefixo += lit;
      i = fim + 1;
    } else if (ch === '[') {
      const fim = primeira.indexOf(']', i + 1);
      if (fim < 0) return null;
      const bloco = primeira.slice(i + 1, fim);
      if (bloco.startsWith('$')) {
        const simbolo = bloco.slice(1).split('-')[0];
        if (!simbolo || /[#0]/.test(simbolo)) return null;
        if (numero) depoisDoNumero = true;
        if (depoisDoNumero) sufixo += simbolo; else prefixo += simbolo;
      } else if (!/^[A-Za-z]+$/.test(bloco)) {
        return null;                                 // condição [>100] etc.: não entendemos
      }
      i = fim + 1;
    } else if (ch === '#' || ch === '0' || ch === ',' || ch === '.') {
      if (depoisDoNumero) return null;               // número partido por texto: não entendemos
      numero += ch;
      i++;
    } else if (ch === '%') {
      percentual = true;
      if (numero) depoisDoNumero = true;
      if (depoisDoNumero) sufixo += '%'; else prefixo += '%';
      i++;
    } else if (ch === ' ') {
      if (numero) depoisDoNumero = true;
      if (depoisDoNumero) sufixo += ' '; else prefixo += ' ';
      i++;
    } else if (ch === '\\' && i + 1 < primeira.length) {
      const lit = primeira[i + 1];
      if (numero) depoisDoNumero = true;
      if (depoisDoNumero) sufixo += lit; else prefixo += lit;
      i += 2;
    } else {
      return null;                                   // data, texto livre, sinal, E+: fora do que tratamos
    }
  }
  if (!/[#0]/.test(numero)) return null;
  if (!/^[#0,]*(\.[#0]*)?$/.test(numero) || (numero.match(/\./g) ?? []).length > 1) return null;
  const partes = numero.split('.');
  const casas = partes.length > 1 ? (partes[1].match(/0/g) ?? []).length : 0;
  return { prefixo, sufixo, numero, percentual, agrupado: partes[0].includes(','), casas };
}

/** Multiplicador do formato de porcentagem (0,5 vira 50%). */
const PERCENTUAL = 100;
/**
 * Folga para o arredondamento de ponto flutuante: 1,005 × 100 pode dar 100,49999999999999 e arredondar errado.
 * Somar 1e-9 antes de arredondar corrige esses casos sem mudar nenhum valor real.
 */
const TOLERANCIA_ARREDONDAMENTO = 1e-9;
/** Quantos dígitos formam um grupo de milhar (1.234.567). */
const DIGITOS_DO_GRUPO = 3;

/**
 * Número com o código de formato, como aparece na planilha. `null` se o código não é entendido. Como faz: lê o código;
 * se for porcentagem, multiplica por 100; arredonda no módulo (meio para cima) nas casas do código; monta a parte
 * inteira com ou sem milhar, o separador decimal do idioma e o sinal. Número negativo que arredonda para zero sai sem sinal.
 */
export function formatarNumero(valor: number, codigo: string | undefined, opcoes: OpcoesFormato): string | null {
  if (!Number.isFinite(valor)) return null;
  const f = lerFormato(codigo);
  if (!f) return null;
  const x = f.percentual ? valor * PERCENTUAL : valor;
  const fator = 10 ** f.casas;
  const r = Math.round(Math.abs(x) * fator + TOLERANCIA_ARREDONDAMENTO) / fator;   // arredondamento "meio para cima" no módulo
  const [inteiro, frac = ''] = r.toFixed(f.casas).split('.');
  const sepMil = opcoes.locale === 'pt' ? '.' : ',';
  const sepDec = opcoes.locale === 'pt' ? ',' : '.';
  const grupos = f.agrupado && opcoes.milhar ? agrupar(inteiro, sepMil) : inteiro;
  const corpo = f.casas > 0 ? grupos + sepDec + frac : grupos;
  const sinal = valor < 0 && r !== 0 ? '-' : '';
  return sinal + f.prefixo + corpo + f.sufixo;
}

/** Só a primeira seção do código (antes de `;` fora de aspas). */
function firstSection(codigo: string): string {
  let dentro = false;
  for (let i = 0; i < codigo.length; i++) {
    const ch = codigo[i];
    if (ch === '"') dentro = !dentro;
    else if (ch === ';' && !dentro) return codigo.slice(0, i);
  }
  return codigo;
}

/** 1234567 → "1.234.567" (com o separador dado). Como faz: põe o separador a cada 3 dígitos, contando da direita. */
function agrupar(digitos: string, sep: string): string {
  let saida = '';
  for (let i = 0; i < digitos.length; i++) {
    if (i > 0 && (digitos.length - i) % DIGITOS_DO_GRUPO === 0) saida += sep;
    saida += digitos[i];
  }
  return saida;
}
