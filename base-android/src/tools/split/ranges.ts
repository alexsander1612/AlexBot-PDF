/**
 * Intervalos de páginas para Dividir/Extrair. Puro (sem pdf-lib nem DOM): usado pela tela e pelos testes no node.
 * Entrada no formato "1-3, 5, 8-" (base 1, como o usuário vê); saída em listas de índices base 0, uma por parte.
 */
export type RangesResult = { ok: true; parts: number[][] } | { ok: false; error: string };

export function parseRanges(text: string, total: number): RangesResult {
  if (!Number.isInteger(total) || total < 1) return { ok: false, error: 'O PDF não tem páginas.' };
  const tokens = text.split(/[,;]/).map(t => t.trim()).filter(Boolean);
  if (!tokens.length) return { ok: false, error: 'Informe as páginas, por exemplo: 1-3, 5, 8-' };
  const parts: number[][] = [];
  for (const raw of tokens) {
    const t = raw.replace(/[–—]/g, '-').replace(/\s+/g, '');
    const m = /^(\d+)?(-)?(\d+)?$/.exec(t);
    if (!m || (!m[1] && !m[3])) return { ok: false, error: `"${raw}" não é um intervalo válido. Use números e hífen, como 1-3 ou 8-.` };
    const a = m[1] ? Number(m[1]) : 1;
    const b = m[2] ? (m[3] ? Number(m[3]) : total) : a;
    if (a < 1 || b < 1) return { ok: false, error: 'As páginas começam em 1.' };
    if (a > total || b > total) {
      const p = Math.max(a, b);
      return { ok: false, error: `A página ${p} não existe: o PDF tem ${total} ${total === 1 ? 'página' : 'páginas'}.` };
    }
    if (a > b) return { ok: false, error: `Intervalo invertido em "${raw}": use ${b}-${a}.` };
    parts.push(Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i));
  }
  return { ok: true, parts };
}

/** Partes de N em N páginas (a última pode ser menor). */
export function everyN(n: number, total: number): RangesResult {
  if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'Informe um número inteiro de páginas, a partir de 1.' };
  if (!Number.isInteger(total) || total < 1) return { ok: false, error: 'O PDF não tem páginas.' };
  if (n >= total) return { ok: false, error: `Com ${n} páginas por parte sairia um arquivo só (o PDF tem ${total}).` };
  const parts: number[][] = [];
  for (let s = 0; s < total; s += n) parts.push(Array.from({ length: Math.min(n, total - s) }, (_, i) => s + i));
  return { ok: true, parts };
}

/** Descrição curta de uma parte, para nomes de arquivo e listas: "1-3", "5". */
export function partLabel(part: number[]): string {
  if (!part.length) return '';
  const a = part[0] + 1, b = part[part.length - 1] + 1;
  return a === b ? String(a) : `${a}-${b}`;
}
