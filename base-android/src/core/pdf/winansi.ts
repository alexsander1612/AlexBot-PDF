/**
 * Texto x codificação WinAnsi (cp1252), a da Helvetica padrão do PDF. Todo o português cabe nela.
 * Fonte única do projeto (ata 1, D1/D5): fonts.ts, handlers e toPdf importam daqui. Puro, sem dependências.
 */

/** Os 27 caracteres de 0x80–0x9F que o WinAnsi mapeia para outros pontos Unicode. */
const EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const isLineCtl = (c: number) => c === 0x0a || c === 0x0d || c === 0x09;
const inWinAnsi = (ch: string) => {
  const c = ch.codePointAt(0)!;
  return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || EXTRA.has(ch);
};

/** true se todo o texto pode ser escrito com a Helvetica padrão. Quebra de linha e tab são aceitas. */
export function isWinAnsi(text: string): boolean {
  for (const ch of text) if (!isLineCtl(ch.codePointAt(0)!) && !inWinAnsi(ch)) return false;
  return true;
}

/** Equivalentes legíveis para símbolos comuns fora do WinAnsi. */
const SWAPS: Record<string, string> = {
  '≥': '>=', '≤': '<=', '≠': '!=', '→': '->', '←': '<-', '⇒': '=>', '↔': '<->', '✓': 'v', '✔': 'v', '✗': 'x', '✕': 'x', '✘': 'x',
  ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', '−': '-', '‐': '-', '‑': '-', '′': "'", '″': '"',
};

/**
 * Deixa o texto desenhável com a Helvetica padrão: normaliza (NFC, para "a" + til virar "ã"),
 * mantém \n e \t, tira outros caracteres de controle, troca símbolos conhecidos por equivalentes
 * e o resto por `fallback`.
 */
export function winAnsiSafe(text: string, fallback = '?'): string {
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const c = ch.codePointAt(0)!;
    if (isLineCtl(c) || inWinAnsi(ch)) { out += ch; continue; }
    if (c < 0x20 || (c >= 0x7f && c < 0xa0) || c === 0x200b || c === 0xfeff) continue; // controle e invisíveis
    out += SWAPS[ch] ?? fallback;
  }
  return out;
}
