/**
 * Anotações gravadas DENTRO do PDF (ISO 32000), cada uma com aparência própria (/AP),
 * para aparecerem iguais em qualquer leitor (Acrobat, Chrome, pdf.js). Dono: WP2.
 *
 * Coordenadas: as ops chegam no espaço de usuário do PDF (o viewport do pdf.js já desconta
 * o CropBox deslocado). A página pode ter /Rotate: o que precisa ficar "em pé" para quem lê
 * (nota, texto livre, linha do sublinhado) é desenhado num quadro visual e girado pela /Matrix da aparência.
 */
import { PDFName, PDFString, PDFHexString, PDFArray, PDFDict, PDFRef, PDFNumber } from '@cantoo/pdf-lib';
import type { PDFDocument, PDFFont, PDFPage } from '@cantoo/pdf-lib';
import type { HandlerMap, OpOf, ApplyCtx } from '../apply.ts';
import type { Pt, Rect, RGB } from '../ops.ts';
import { isWinAnsi, winAnsiSafe } from '../../pdf/winansi.ts';
import { helveticaFor } from '../fonts.ts';
import { AVISO_FONTE_TROCADA } from '../avisos.ts';
import { rotationOf } from './rotation.ts';
import type { PageRotation } from './rotation.ts';

const n = (v: number) => (Math.round(v * 1000) / 1000).toString();
const rgbStr = ([r, g, b]: RGB) => `${n(r)} ${n(g)} ${n(b)}`;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/* ------------------------------------------------------------------ utilidades gerais */

/** Acrescenta a anotação ao /Annots da página. */
export function attachAnnot(doc: PDFDocument, pageIndex: number, ref: PDFRef) {
  const page = doc.getPage(pageIndex);
  const annots = page.node.lookup(PDFName.of('Annots'));
  if (annots instanceof PDFArray) annots.push(ref);
  else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
}

/** Rotação da página (0, 90, 180 ou 270): delega à função única do app (rotation.ts, G39/E-03, mesma regra do pdf.js). */
export function pageRotation(page: PDFPage): PageRotation {
  return rotationOf(page);
}

/** Matriz que gira o quadro visual (em pé para o leitor) para o espaço da página: rotação anti-horária de R graus. */
function rotMatrix(r: number): number[] {
  switch (r) {
    case 90: return [0, 1, -1, 0, 0, 0];
    case 180: return [-1, 0, 0, -1, 0, 0];
    case 270: return [0, -1, 1, 0, 0, 0];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

/** Caixa visível da página (CropBox) em coordenadas de usuário. */
function cropRect(page: PDFPage): Rect {
  const b = page.getCropBox();
  return [b.x, b.y, b.x + b.width, b.y + b.height];
}

const normRect = (r: Rect): Rect => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
const finite = (...v: number[]) => v.every(Number.isFinite);

/** Campos comuns a toda anotação nossa: /NM, /T, /M, /F 4 (imprimir), /P, /C. */
function common(ctx: ApplyCtx, page: PDFPage, id: string, author: string | undefined, color?: RGB) {
  return {
    Type: 'Annot', F: 4, P: page.ref,
    NM: PDFString.of(id),
    T: PDFHexString.fromText(author?.trim() || 'Eu'),
    M: PDFString.fromDate(ctx.now),
    CreationDate: PDFString.fromDate(ctx.now),
    ...(color ? { C: color.map(clamp01) } : {}),
  };
}

/* ------------------------------------------------------------------ texto e fonte */

/** Texto da caixa limpo: NFC, quebras de linha normalizadas, sem caracteres de controle. */
const cleanText = (t: string) => t.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
  .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\ufeff]/g, '');

/**
 * Fonte do /AP do texto livre: Helvetica quando o texto cabe em WinAnsi; senão a fonte embutida (subset)
 * do fonts.ts (WP3) pelo carregador do contexto (ctx.fontFor). Se a fonte embutida não carregar, cai na
 * Helvetica com os caracteres trocados (a gravação nunca falha por causa de fonte; o /Contents guarda o
 * texto original). Essa troca registra o aviso AVISO_FONTE_TROCADA no contexto, para a tela avisar o usuário.
 */
async function fontForBox(doc: PDFDocument, text: string, ctx: ApplyCtx): Promise<{ font: PDFFont; shown: string; name: string }> {
  if (!isWinAnsi(text)) {
    try { return { font: await ctx.fontFor(doc, text), shown: text, name: 'F0' }; } catch {
      // fonte embutida falhou: o aviso vai para a tela; o PDF segue com a Helvetica, como antes
      ctx.avisos.add(AVISO_FONTE_TROCADA);
    }
  }
  return { font: await helveticaFor(doc), shown: winAnsiSafe(text), name: 'Helv' };
}

/** Quebra o texto em linhas que cabem em `maxW` (quebra palavras longas por caractere). */
export function wrapText(text: string, font: Pick<PDFFont, 'widthOfTextAtSize'>, size: number, maxW: number): string[] {
  const w = (s: string) => font.widthOfTextAtSize(s, size);
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/ +/)) {
      const cand = line ? `${line} ${word}` : word;
      if (w(cand) <= maxW) { line = cand; continue; }
      if (line) { lines.push(line); line = ''; }
      if (w(word) <= maxW) { line = word; continue; }
      for (const ch of word) { // palavra maior que a linha: corta por caractere
        if (line && w(line + ch) > maxW) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

/* ------------------------------------------------------------------ marcação de texto */

/**
 * QuadPoints na ordem do texto como o leitor o vê (sup-esq, sup-dir, inf-esq, inf-dir),
 * considerando o /Rotate da página.
 */
export function quadPointsFor(q: Rect, rot: number): number[] {
  const [x0, y0, x1, y1] = normRect(q);
  switch (rot) {
    case 90: return [x0, y0, x0, y1, x1, y0, x1, y1];
    case 180: return [x1, y0, x0, y0, x1, y1, x0, y1];
    case 270: return [x1, y1, x1, y0, x0, y1, x0, y0];
    default: return [x0, y1, x1, y1, x0, y0, x1, y0];
  }
}

/** Linha horizontal (para o leitor) dentro do quad, a `frac` da altura visual contando da base. */
function lineInQuad(q: Rect, rot: number, frac: number): { a: Pt; b: Pt; h: number } {
  const [x0, y0, x1, y1] = normRect(q);
  const h = rot % 180 === 0 ? y1 - y0 : x1 - x0;
  const off = h * frac;
  switch (rot) {
    case 90: return { a: [x1 - off, y0], b: [x1 - off, y1], h };
    case 180: return { a: [x1, y1 - off], b: [x0, y1 - off], h };
    case 270: return { a: [x0 + off, y1], b: [x0 + off, y0], h };
    default: return { a: [x0, y0 + off], b: [x1, y0 + off], h };
  }
}

function addTextMarkup(doc: PDFDocument, op: OpOf<'highlight' | 'underline' | 'strike'>, ctx: ApplyCtx) {
  const quads = op.quads.map(normRect).filter(q => finite(...q) && q[2] > q[0] && q[3] > q[1]);
  if (!quads.length) throw new Error('Seleção vazia: nada para marcar.');
  const c = doc.context;
  const page = doc.getPage(op.pageIndex);
  const rot = pageRotation(page);
  const xs = quads.flatMap(q => [q[0], q[2]]), ys = quads.flatMap(q => [q[1], q[3]]);
  const rect: Rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const quadPoints = quads.flatMap(q => quadPointsFor(q, rot));
  const color = op.color.map(clamp01) as RGB;

  let content: string; let alpha: number; let subtype: string;
  const gs: Record<string, string | number> = { Type: 'ExtGState', CA: 1 };
  if (op.kind === 'highlight') {
    subtype = 'Highlight'; alpha = op.opacity ?? 0.4;
    gs.ca = alpha; gs.BM = 'Multiply';
    const path = quads.map(([x0, y0, x1, y1]) => `${n(x0)} ${n(y0)} m ${n(x1)} ${n(y0)} l ${n(x1)} ${n(y1)} l ${n(x0)} ${n(y1)} l h`).join(' ');
    content = `/GS0 gs ${rgbStr(color)} rg ${path} f`;
  } else {
    subtype = op.kind === 'underline' ? 'Underline' : 'StrikeOut'; alpha = op.opacity ?? 1;
    gs.CA = alpha;
    content = `/GS0 gs ${rgbStr(color)} RG 0 J ` + quads.map(q => {
      const probe = lineInQuad(q, rot, 0);
      const lw = Math.max(0.6, probe.h * 0.07);
      const { a, b } = lineInQuad(q, rot, op.kind === 'underline' ? Math.min(0.5, lw / probe.h + 0.04) : 0.45);
      return `${n(lw)} w ${n(a[0])} ${n(a[1])} m ${n(b[0])} ${n(b[1])} l S`;
    }).join(' ');
  }
  const ap = c.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: rect, Resources: { ExtGState: { GS0: gs } } });
  const annot = c.obj({
    ...common(ctx, page, op.id, op.author, color),
    Subtype: subtype, Rect: rect, QuadPoints: quadPoints, CA: alpha,
    AP: { N: c.register(ap) },
    ...(op.contents ? { Contents: PDFHexString.fromText(op.contents) } : {}),
  });
  attachAnnot(doc, op.pageIndex, c.register(annot));
}

/* ------------------------------------------------------------------ caneta (Ink) */

/** Ramer–Douglas–Peucker: tira pontos quase colineares (tolerância em pontos do PDF). */
export function simplifyPath(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const dist = (p: Pt, a: Pt, b: Pt) => {
    const dx = b[0] - a[0], dy = b[1] - a[1]; const len = Math.hypot(dx, dy);
    if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
  };
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let max = 0, idx = -1;
    for (let i = s + 1; i < e; i++) { const d = dist(pts[i], pts[s], pts[e]); if (d > max) { max = d; idx = i; } }
    if (idx > 0 && max > eps) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Caminho suave: curvas que passam pelos pontos médios (quadráticas convertidas em cúbicas). */
function smoothPath(p: Pt[]): string {
  if (p.length === 1) return `${n(p[0][0])} ${n(p[0][1])} m ${n(p[0][0])} ${n(p[0][1])} l`;
  let s = `${n(p[0][0])} ${n(p[0][1])} m`;
  if (p.length === 2) return `${s} ${n(p[1][0])} ${n(p[1][1])} l`;
  let cur = p[0];
  for (let i = 1; i < p.length - 1; i++) {
    const ctl = p[i];
    const end: Pt = [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2];
    const c1: Pt = [cur[0] + (2 / 3) * (ctl[0] - cur[0]), cur[1] + (2 / 3) * (ctl[1] - cur[1])];
    const c2: Pt = [end[0] + (2 / 3) * (ctl[0] - end[0]), end[1] + (2 / 3) * (ctl[1] - end[1])];
    s += ` ${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(end[0])} ${n(end[1])} c`;
    cur = end;
  }
  const last = p[p.length - 1];
  return `${s} ${n(last[0])} ${n(last[1])} l`;
}

function addInk(doc: PDFDocument, op: OpOf<'ink'>, ctx: ApplyCtx) {
  const width = Math.min(50, Math.max(0.25, Number.isFinite(op.width) ? op.width : 2));
  const paths = op.paths
    .map(path => path.filter(p => finite(p[0], p[1])))
    .filter(path => path.length > 0)
    .map(path => simplifyPath(path, Math.max(0.15, width * 0.12)));
  if (!paths.length) throw new Error('Traço vazio: nada para desenhar.');
  const c = doc.context;
  const page = doc.getPage(op.pageIndex);
  const all = paths.flat();
  const pad = width / 2 + 1;
  const rect: Rect = [
    Math.min(...all.map(p => p[0])) - pad, Math.min(...all.map(p => p[1])) - pad,
    Math.max(...all.map(p => p[0])) + pad, Math.max(...all.map(p => p[1])) + pad,
  ];
  const color = op.color.map(clamp01) as RGB;
  const alpha = op.opacity ?? 1;
  const content = `/GS0 gs ${rgbStr(color)} RG ${n(width)} w 1 J 1 j ` + paths.map(p => `${smoothPath(p)} S`).join(' ');
  const ap = c.stream(content, {
    Type: 'XObject', Subtype: 'Form', BBox: rect,
    Resources: { ExtGState: { GS0: { Type: 'ExtGState', CA: alpha, ca: alpha } } },
  });
  const annot = c.obj({
    ...common(ctx, page, op.id, op.author, color),
    Subtype: 'Ink', Rect: rect, CA: alpha,
    InkList: paths.map(p => p.flatMap(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])),
    BS: { Type: 'Border', W: width, S: 'S' },
    AP: { N: c.register(ap) },
  });
  attachAnnot(doc, op.pageIndex, c.register(annot));
}

/* ------------------------------------------------------------------ nota (Text) */

const NOTE = 20; // lado do ícone, em pontos

/** Balão de comentário simples no quadro 0..20, com a cor da nota. */
function balloonAppearance(color: RGB): string {
  const dark = color.map(v => v * 0.55) as RGB;
  return [
    `${rgbStr(color)} rg ${rgbStr(dark)} RG 1 w 1 j`,
    // corpo com cantos arredondados e rabinho para baixo à esquerda
    '3 18.5 m 17 18.5 l 18.1 18.5 18.5 18.1 18.5 17 c 18.5 8 l 18.5 6.9 18.1 6.5 17 6.5 c',
    '9 6.5 l 5 2 l 5.5 6.5 l 3 6.5 l 1.9 6.5 1.5 6.9 1.5 8 c 1.5 17 l 1.5 18.1 1.9 18.5 3 18.5 c h B',
    // linhas de texto
    `${rgbStr(dark)} RG 1.2 w 0 J 4.5 15 m 15.5 15 l S 4.5 12.5 m 15.5 12.5 l S 4.5 10 m 12 10 l S`,
  ].join(' ');
}

function addNote(doc: PDFDocument, op: OpOf<'note'>, ctx: ApplyCtx) {
  if (!finite(op.at[0], op.at[1])) throw new Error('Posição da nota inválida.');
  const c = doc.context;
  const page = doc.getPage(op.pageIndex);
  const rot = pageRotation(page);
  const [cx0, cy0, cx1, cy1] = cropRect(page);
  // centrada no toque, sem sair da parte visível da página
  const x = Math.min(Math.max(op.at[0] - NOTE / 2, cx0), Math.max(cx0, cx1 - NOTE));
  const y = Math.min(Math.max(op.at[1] - NOTE / 2, cy0), Math.max(cy0, cy1 - NOTE));
  const rect: Rect = [x, y, x + NOTE, y + NOTE];
  const color = op.color.map(clamp01) as RGB;
  const ap = c.stream(balloonAppearance(color), {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, NOTE, NOTE], Matrix: rotMatrix(rot), Resources: {},
  });
  const annot = c.obj({
    ...common(ctx, page, op.id, op.author, color),
    Subtype: 'Text', Rect: rect, Name: 'Comment', Open: false,
    Contents: PDFHexString.fromText(op.text ?? ''),
    AP: { N: c.register(ap) },
  });
  attachAnnot(doc, op.pageIndex, c.register(annot));
}

/* ------------------------------------------------------------------ texto livre (FreeText) */

interface FreeTextLook { rect: Rect; text: string; size: number; color: RGB }

/**
 * Monta a aparência do texto livre: linhas quebradas na largura visual, em pé para o leitor.
 * Se o texto não couber, a caixa cresce para baixo (na direção visual), até a borda da página.
 */
async function freeTextAppearance(doc: PDFDocument, page: PDFPage, look: FreeTextLook, ctx: ApplyCtx) {
  const c = doc.context;
  const { font, shown, name } = await fontForBox(doc, cleanText(look.text), ctx);
  const rot = pageRotation(page);
  const size = Math.min(144, Math.max(4, Number.isFinite(look.size) ? look.size : 12));
  let rect = normRect(look.rect);
  const pad = 2;
  const side = rot % 180 === 0;
  const vw = Math.max(size, side ? rect[2] - rect[0] : rect[3] - rect[1]);
  let vh = side ? rect[3] - rect[1] : rect[2] - rect[0];
  const lines = wrapText(shown, font, size, Math.max(size, vw - 2 * pad));
  const lead = size * 1.2;
  const need = lines.length * lead + 2 * pad;
  if (need > vh) {
    const [cx0, cy0, cx1, cy1] = cropRect(page);
    const extra = need - vh;
    let [x0, y0, x1, y1] = rect;
    if (rot === 0) y0 = Math.max(cy0, y0 - extra);
    else if (rot === 90) x1 = Math.min(cx1, x1 + extra);
    else if (rot === 180) y1 = Math.min(cy1, y1 + extra);
    else x0 = Math.max(cx0, x0 - extra);
    rect = [x0, y0, x1, y1];
    vh = side ? y1 - y0 : x1 - x0;
  }
  if (side) rect = [rect[0], rect[1], rect[0] + vw, rect[3]]; else rect = [rect[0], rect[1], rect[2], rect[1] + vw];
  const color = look.color.map(clamp01) as RGB;
  const ascent = size * 0.78;
  const body = lines.map((ln, i) => {
    if (!ln) return '';
    const y = vh - pad - ascent - i * lead;
    return `1 0 0 1 ${n(pad)} ${n(y)} Tm ${font.encodeText(ln).toString()} Tj`;
  }).filter(Boolean).join(' ');
  const content = `/Tx BMC q 0 0 ${n(vw)} ${n(vh)} re W n BT /${name} ${n(size)} Tf ${rgbStr(color)} rg ${body} ET Q EMC`;
  const ap = c.stream(content, {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, vw, vh], Matrix: rotMatrix(rot),
    Resources: { Font: { [name]: font.ref } },
  });
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return {
    rect, rot, size, color, apRef: c.register(ap),
    DA: PDFString.of(`/Helv ${n(size)} Tf ${rgbStr(color)} rg`),
    DS: PDFString.of(`font: Helvetica ${n(size)}pt; color: #${color.map(hex).join('')}`),
  };
}

async function addFreeText(doc: PDFDocument, op: OpOf<'freeText'>, ctx: ApplyCtx) {
  if (!finite(...op.rect)) throw new Error('Caixa de texto inválida.');
  const text = (op.text ?? '').trim();
  if (!text) return; // caixa vazia não vira anotação
  const c = doc.context;
  const page = doc.getPage(op.pageIndex);
  const look = await freeTextAppearance(doc, page, { rect: op.rect, text: op.text, size: op.size, color: op.color }, ctx);
  // `author` não está no contrato do freeText; a interface o manda quando pode.
  const author = (op as { author?: unknown }).author;
  const annot = c.obj({
    ...common(ctx, page, op.id, typeof author === 'string' ? author : undefined),
    Subtype: 'FreeText', Rect: look.rect,
    Contents: PDFHexString.fromText(op.text),
    DA: look.DA, DS: look.DS, Q: 0,
    BS: { Type: 'Border', W: 0 },
    ...(look.rot ? { Rotate: look.rot } : {}),
    AP: { N: look.apRef },
  });
  attachAnnot(doc, op.pageIndex, c.register(annot));
}

/* ------------------------------------------------------------------ apagar e editar anotações salvas */

/** "12R" / "12R3" (formato do pdf.js) → PDFRef. */
export function parseAnnotId(id: string): PDFRef | null {
  const m = /^(\d+)R(\d*)$/.exec(id ?? '');
  return m ? PDFRef.of(Number(m[1]), m[2] ? Number(m[2]) : 0) : null;
}
const sameRef = (a: unknown, b: PDFRef) => a instanceof PDFRef && a.objectNumber === b.objectNumber && a.generationNumber === b.generationNumber;

function annotDict(doc: PDFDocument, annotId: string): { ref: PDFRef; dict: PDFDict } | null {
  const ref = parseAnnotId(annotId);
  if (!ref) return null;
  const dict = doc.context.lookup(ref);
  return dict instanceof PDFDict ? { ref, dict } : null;
}
const isWidget = (d: PDFDict) => d.get(PDFName.of('Subtype')) === PDFName.of('Widget');

function deleteAnnot(doc: PDFDocument, op: OpOf<'deleteAnnot'>) {
  const found = annotDict(doc, op.annotId);
  if (!found) return; // já não existe: o estado pedido já vale
  if (isWidget(found.dict)) throw new Error('Campos de formulário não podem ser apagados como comentário.');
  // ordem de busca: a página da op e, se não estiver lá, as demais
  const pages = doc.getPages();
  const order = [op.pageIndex, ...pages.map((_, i) => i).filter(i => i !== op.pageIndex)];
  for (const i of order) {
    const annots = pages[i]?.node.Annots();
    if (!annots || !annots.asArray().some(a => sameRef(a, found.ref))) continue;
    // a anotação, o seu /Popup e as respostas (/IRT) com os popups delas
    const doomed: PDFRef[] = [found.ref];
    const popup = found.dict.get(PDFName.of('Popup'));
    if (popup instanceof PDFRef) doomed.push(popup);
    for (const a of annots.asArray()) {
      if (!(a instanceof PDFRef)) continue;
      const d = doc.context.lookup(a);
      if (!(d instanceof PDFDict) || isWidget(d)) continue;
      if (sameRef(d.get(PDFName.of('IRT')), found.ref) || sameRef(d.get(PDFName.of('Parent')), found.ref)) {
        doomed.push(a);
        const p = d.get(PDFName.of('Popup')); if (p instanceof PDFRef) doomed.push(p);
      }
    }
    const keep = annots.asArray().filter(a => !doomed.some(r => sameRef(a, r)));
    pages[i].node.set(PDFName.of('Annots'), doc.context.obj(keep));
    for (const r of doomed) doc.context.delete(r);
    return;
  }
}

async function setAnnotContents(doc: PDFDocument, op: OpOf<'setAnnotContents'>, ctx: ApplyCtx) {
  const found = annotDict(doc, op.annotId);
  if (!found) throw new Error('O comentário que você editou não existe mais neste arquivo.');
  const { dict } = found;
  if (isWidget(dict)) throw new Error('Campos de formulário são editados em Preencher e assinar.');
  dict.set(PDFName.of('Contents'), PDFHexString.fromText(op.text));
  dict.set(PDFName.of('M'), PDFString.fromDate(ctx.now));
  dict.delete(PDFName.of('RC')); // texto rico antigo mostraria o conteúdo anterior em outros leitores
  if (dict.get(PDFName.of('Subtype')) === PDFName.of('FreeText')) {
    // a aparência do texto livre mostra o próprio texto: refaz com a fonte e a cor do /DA
    const page = doc.getPage(Math.max(0, Math.min(op.pageIndex, doc.getPageCount() - 1)));
    const rectArr = dict.lookup(PDFName.of('Rect'));
    const rect = rectArr instanceof PDFArray ? rectArr.asArray().map(v => (v instanceof PDFNumber ? v.asNumber() : 0)) as Rect : null;
    if (!rect) return;
    const daObj = dict.lookup(PDFName.of('DA'));
    const da = daObj instanceof PDFString || daObj instanceof PDFHexString ? daObj.decodeText() : '';
    const size = Number(/([\d.]+)\s+Tf/.exec(da)?.[1]) || 12;
    const m = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da);
    const g = /([\d.]+)\s+g\b/.exec(da);
    const color: RGB = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : g ? [Number(g[1]), Number(g[1]), Number(g[1])] : [0, 0, 0];
    const look = await freeTextAppearance(doc, page, { rect, text: op.text, size, color }, ctx);
    dict.set(PDFName.of('Rect'), doc.context.obj(look.rect));
    dict.set(PDFName.of('AP'), doc.context.obj({ N: look.apRef }));
    dict.set(PDFName.of('DA'), look.DA);
  }
}

export const annotHandlers: HandlerMap = {
  highlight: addTextMarkup,
  underline: addTextMarkup,
  strike: addTextMarkup,
  ink: addInk,
  note: addNote,
  freeText: addFreeText,
  deleteAnnot,
  setAnnotContents,
};
