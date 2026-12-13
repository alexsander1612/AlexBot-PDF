/**
 * /Rotate da página: função ÚNICA do app (G39, decisão E-03/DB-2, D52). Dono: WP4 (Tito).
 * Segue exatamente o pdf.js (o que o usuário VÊ na tela), para que o que os handlers gravam caia no mesmo lugar:
 *  - valor que não é número, não é múltiplo de 90 (45, 89.5, NaN, Infinity) → 0;
 *  - string do PDF ((90) ou <3930>) vira número pelos bytes crus, como no JS do pdf.js ("90" % 90 === 0 → 90); nome, array etc. → 0 (D68);
 *  - múltiplos de 90 vão para 0..270 (450 → 90, -90 → 270, -450 → 270);
 *  - herança: vale o /Rotate mais próximo subindo pelos /Parent (o da própria página primeiro).
 * Usado por pages.ts; annot.ts (Nina) e form.ts (Flora) passam a importar na Onda 2.
 */
import { PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from '@cantoo/pdf-lib';
import type { PDFObject, PDFPage } from '@cantoo/pdf-lib';

export type PageRotation = 0 | 90 | 180 | 270;

/** Normaliza um valor de /Rotate (número cru ou PDFNumber) com a semântica do pdf.js. */
export function normalizeRotate(value: unknown): PageRotation {
  let n = NaN;
  if (value instanceof PDFNumber) n = value.asNumber();
  else if (typeof value === 'number') n = value;
  else if (value instanceof PDFString || value instanceof PDFHexString) {
    // pdf.js: "90" % 90 coage a string para número. Ele usa os bytes crus (sem decodificar UTF-16), então fazemos igual.
    try { const b = value.asBytes(); let t = ''; for (let i = 0; i < b.length; i++) t += String.fromCharCode(b[i]); n = Number(t); } catch { n = NaN; }
  }
  if (!n || n % 90 !== 0) return 0; // 0, NaN, Infinity, 45...
  return ((((n % 360) + 360) % 360) as PageRotation);
}

const ROTATE = PDFName.of('Rotate'), PARENT = PDFName.of('Parent');
const MAX_DEPTH = 100; // mesma ordem de grandeza do pdf.js; também corta ciclos de /Parent

/** /Rotate efetivo de uma página (folha), com herança e proteção contra ciclos e referências quebradas. */
export function rotationOf(page: PDFPage): PageRotation {
  const ctx = page.doc.context;
  const seen = new Set<PDFDict>();
  let node: PDFObject | undefined = page.node;
  for (let depth = 0; node instanceof PDFDict && !seen.has(node) && depth < MAX_DEPTH; depth++) {
    seen.add(node);
    const raw = node.get(ROTATE);
    if (raw !== undefined) {
      let v: PDFObject | undefined = raw;
      try { if (raw instanceof PDFRef) v = ctx.lookup(raw); } catch { v = undefined; }
      return normalizeRotate(v);
    }
    const parent = node.get(PARENT);
    try { node = parent instanceof PDFRef ? ctx.lookup(parent) : parent; } catch { return 0; }
  }
  return 0;
}
