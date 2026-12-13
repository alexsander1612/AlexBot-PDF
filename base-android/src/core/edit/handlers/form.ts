/**
 * Formulários (AcroForm), marcas e assinaturas. Dono: WP3.
 *
 * DECISÃO: marcas (✓ ✕ • — data, texto livre) e assinaturas/rubricas vão para o CONTEÚDO DA PÁGINA, não para anotações.
 * - Aparecem e imprimem em qualquer leitor (anotação depende de /F Print e de o leitor mostrar anotações; muitos
 *   "imprimir sem comentários" as somem), e ferramentas que achatam ou removem comentários não as apagam.
 * - Não se misturam com os comentários do modo Comentar (lista, borracha, deleteAnnot): uma assinatura não deve
 *   ser apagada por engano como se fosse um comentário.
 * - É o que se espera de "preencher e assinar": o resultado salvo é o documento final. Antes de salvar, tudo continua
 *   móvel, redimensionável e desfazível (as ops ficam pendentes no app).
 * - Custo aceito: depois de salvo, só se altera pelo conteúdo da página (como num papel assinado).
 * Cada desenho entra entre q/Q, com uma matriz que o deixa "em pé" para quem lê, mesmo com /Rotate 90/180/270.
 */
import {
  PDFName, PDFDict, PDFHexString, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject,
  setLineWidth, setLineCap, setLineJoin, setStrokingRgbColor, setFillingRgbColor,
  moveTo, lineTo, appendBezierCurve, closePath, stroke, fill,
  beginText, endText, setFontAndSize, showText, moveText, LineCapStyle, LineJoinStyle,
} from '@cantoo/pdf-lib';
import type { PDFDocument, PDFField, PDFFont, PDFOperator, PDFPage } from '@cantoo/pdf-lib';
import type { HandlerMap, OpOf, ApplyCtx } from '../apply.ts';
import type { Rect } from '../ops.ts';
import { fontFor, helveticaFor, embeddedFor, pickEmbedFile } from '../fonts.ts';
import { rotationOf } from './rotation.ts';
import type { PageRotation } from './rotation.ts';

/** Cor da tinta das marcas e do texto (preto). */
const INK: [number, number, number] = [0, 0, 0];

/* ---------------- geometria ---------------- */

/** Rotação da página (0, 90, 180 ou 270): delega à função única do app (rotation.ts, G39/E-03, mesma regra do pdf.js). */
export function pageRotation(page: PDFPage): PageRotation {
  return rotationOf(page);
}

/**
 * Matriz que leva coordenadas "visuais" (origem no canto inferior esquerdo da caixa como o leitor a vê,
 * x para a direita, y para cima, em pontos) para o espaço de usuário do PDF, dado o retângulo e o /Rotate.
 * O /Rotate gira a página no sentido horário para exibir. Devolve a matriz e a largura/altura visuais.
 */
export function uprightMatrix(rect: Rect, rotation: 0 | 90 | 180 | 270): { m: [number, number, number, number, number, number]; w: number; h: number } {
  const [x0, y0, x1, y1] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
  const W = x1 - x0, H = y1 - y0;
  switch (rotation) {
    case 90: return { m: [0, 1, -1, 0, x1, y0], w: H, h: W };
    case 180: return { m: [-1, 0, 0, -1, x1, y1], w: W, h: H };
    case 270: return { m: [0, -1, 1, 0, x0, y1], w: H, h: W };
    default: return { m: [1, 0, 0, 1, x0, y0], w: W, h: H };
  }
}

function checkRect(rect: Rect, page: PDFPage) {
  if (!Array.isArray(rect) || rect.length !== 4 || rect.some(v => typeof v !== 'number' || !Number.isFinite(v))) throw new Error('Posição inválida.');
  const w = Math.abs(rect[2] - rect[0]), h = Math.abs(rect[3] - rect[1]);
  if (w < 1 || h < 1) throw new Error('O item é pequeno demais para ser gravado.');
  const { width, height } = page.getSize();
  if (w > width * 4 || h > height * 4) throw new Error('O item é maior que a página.');
}

/* ---------------- formulário ---------------- */

/** Estado por documento durante um applyEdits: houve preenchimento? */
const touched = new WeakSet<PDFDocument>();

const q = (s: string) => `“${s}”`;
function hasAcroForm(doc: PDFDocument): boolean {
  return !!doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
}

function setField(field: PDFField, name: string, value: string | boolean) {
  const needString = (): string => {
    if (typeof value !== 'string') throw new Error(`O campo ${q(name)} espera um texto.`);
    return value;
  };
  if (field instanceof PDFCheckBox) {
    if (typeof value !== 'boolean') throw new Error(`O campo ${q(name)} é uma caixa de marcar: use marcado ou desmarcado.`);
    if (value) field.check(); else field.uncheck();
    return;
  }
  if (field instanceof PDFTextField) {
    let v = needString();
    if (!field.isMultiline()) v = v.replace(/\r?\n/g, ' ');
    const max = field.getMaxLength();
    // G37/D53: o limite conta o que o usuário vê (caractere = ponto de código: "ãé😀" são 3), como a tela do app.
    if (max !== undefined && [...v].length > max) throw new Error(`O campo ${q(name)} aceita no máximo ${max} caracteres.`);
    if (max !== undefined && v.length > max) {
      // O pdf-lib conta unidades UTF-16 (o emoji vale 2) e recusaria em inglês. Grava o valor do mesmo jeito que o
      // setText faz (sem texto rico, campo marcado para nova aparência), mantendo o /MaxLen do arquivo.
      field.disableRichFormatting();
      field.acroField.setValue(PDFHexString.fromText(v));
      field.doc.getForm().markFieldAsDirty(field.ref);
      return;
    }
    field.setText(v === '' ? undefined : v);
    return;
  }
  if (field instanceof PDFRadioGroup) {
    const v = needString();
    if (v === '') { field.clear(); return; }
    const options = field.getOptions();
    let opt = options.includes(v) ? v : undefined;
    if (!opt) {
      // O pdf.js informa o nome do estado "ligado" do widget; com /Opt ele difere do valor exportado.
      const on = field.acroField.getOnValues().map(n => n.decodeText());
      const i = on.indexOf(v);
      if (i >= 0 && options[i] !== undefined) opt = options[i];
    }
    if (!opt) throw new Error(`Opção inválida para ${q(name)}: ${q(v)}. Opções: ${options.join(', ') || '(nenhuma)'}.`);
    field.select(opt);
    return;
  }
  if (field instanceof PDFDropdown) {
    const v = needString();
    if (v === '') { field.clear(); return; }
    const options = field.getOptions();
    if (!options.includes(v) && !field.isEditable()) throw new Error(`Opção inválida para ${q(name)}: ${q(v)}. Opções: ${options.join(', ') || '(nenhuma)'}.`);
    field.select(v);
    return;
  }
  if (field instanceof PDFOptionList) {
    const v = needString();
    if (v === '') { field.clear(); return; }
    const options = field.getOptions();
    if (!options.includes(v)) throw new Error(`Opção inválida para ${q(name)}: ${q(v)}. Opções: ${options.join(', ') || '(nenhuma)'}.`);
    field.select(v);
    return;
  }
  throw new Error(`O campo ${q(name)} não pode ser preenchido por aqui.`);
}

async function formValue(doc: PDFDocument, op: OpOf<'formValue'>) {
  if (!hasAcroForm(doc)) throw new Error('Este PDF não tem campos de formulário.');
  const form = doc.getForm();
  const field = form.getFieldMaybe(op.field);
  if (!field) throw new Error(`Campo ${q(op.field)} não encontrado neste PDF.`);
  if (field.isReadOnly()) throw new Error(`O campo ${q(op.field)} é somente leitura.`);
  setField(field, op.field, op.value);
  touched.add(doc);
}

/** Texto que as aparências vão precisar desenhar (para escolher a fonte que cobre tudo). */
function appearanceText(field: PDFField): string {
  if (field instanceof PDFTextField) return field.getText() ?? '';
  if (field instanceof PDFDropdown) return field.getSelected().join('');
  if (field instanceof PDFOptionList) return field.getOptions().join('');   // a lista desenha todas as opções
  return '';
}

/* ---------------- desenho na página ---------------- */

const rgb = (c: [number, number, number]) => c;

/** Caminho de círculo (4 Béziers). */
function circleOps(cx: number, cy: number, r: number): PDFOperator[] {
  const k = 0.5523 * r;
  return [
    moveTo(cx + r, cy),
    appendBezierCurve(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
    appendBezierCurve(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
    appendBezierCurve(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
    appendBezierCurve(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
    closePath(),
  ];
}

/** Data no formato brasileiro dd/mm/aaaa. */
export function dataBR(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** Operadores de texto (uma ou mais linhas) que cabem na caixa w×h, centralizados na vertical, alinhados à esquerda. */
function textOps(page: PDFPage, font: PDFFont, text: string, w: number, h: number): PDFOperator[] {
  const lines = text.split(/\r?\n/);
  const LH = 1.2;
  let size = h / (lines.length * LH);
  for (const l of lines) { const wl = font.widthOfTextAtSize(l, 1); if (wl > 0) size = Math.min(size, (w * 0.98) / wl); }
  size = Math.max(1, Math.min(size, 200));
  const key = page.node.newFontDictionary(font.name, font.ref);
  const blockH = lines.length * size * LH;
  const top = (h + blockH) / 2;
  const ops: PDFOperator[] = [beginText(), setFontAndSize(key, size), setFillingRgbColor(...rgb(INK))];
  lines.forEach((l, i) => {
    // Td é relativo: a 1ª linha vai para a linha base (descendente ≈ 0,22 em), as outras descem uma entrelinha.
    ops.push(i === 0 ? moveText(0, top - size * LH + size * 0.32) : moveText(0, -size * LH), showText(font.encodeText(l)));
  });
  ops.push(endText());
  return ops;
}

async function stamp(doc: PDFDocument, op: OpOf<'stamp'>, ctx: ApplyCtx) {
  const page = doc.getPage(op.pageIndex);
  checkRect(op.rect, page);
  const { m, w, h } = uprightMatrix(op.rect, pageRotation(page));
  const s = Math.min(w, h);
  const body: PDFOperator[] = [];
  const strokeStyle = (lw: number) => [setLineWidth(lw), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round), setStrokingRgbColor(...rgb(INK))];
  switch (op.glyph) {
    case 'check':
      body.push(...strokeStyle(Math.max(0.8, s * 0.12)),
        moveTo(w * 0.15, h * 0.52), lineTo(w * 0.4, h * 0.2), lineTo(w * 0.88, h * 0.82), stroke());
      break;
    case 'cross':
      body.push(...strokeStyle(Math.max(0.8, s * 0.12)),
        moveTo(w * 0.18, h * 0.18), lineTo(w * 0.82, h * 0.82), moveTo(w * 0.18, h * 0.82), lineTo(w * 0.82, h * 0.18), stroke());
      break;
    case 'dot':
      body.push(setFillingRgbColor(...rgb(INK)), ...circleOps(w / 2, h / 2, s * 0.3), fill());
      break;
    case 'line':
      body.push(...strokeStyle(Math.max(0.8, Math.min(h * 0.2, 3))), moveTo(0, h / 2), lineTo(w, h / 2), stroke());
      break;
    case 'date':
    case 'text': {
      // Sem `text`: a data de hoje. Com `text`: o texto (data editada ou texto livre do modo Preencher e assinar).
      const text = (op.text ?? dataBR(ctx.now)).replace(/\s+$/, '');
      if (!text.trim()) throw new Error('O texto está vazio.');
      const font = await fontFor(doc, text);
      body.push(...textOps(page, font, text, w, h));
      break;
    }
    default:
      throw new Error('Marca desconhecida.');
  }
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m), ...body, popGraphicsState());
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function asBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v)) return Uint8Array.from(v as number[]);
  if (v && typeof v === 'object') return Uint8Array.from(Object.values(v as Record<string, number>));   // JSON de um Uint8Array
  throw new Error('A imagem da assinatura está faltando.');
}

async function image(doc: PDFDocument, op: OpOf<'image'>) {
  const page = doc.getPage(op.pageIndex);
  checkRect(op.rect, page);
  const png = asBytes(op.png);
  if (png.length < 8 || PNG_MAGIC.some((b, i) => png[i] !== b)) throw new Error('A imagem da assinatura não é um PNG válido.');
  let img;
  try { img = await doc.embedPng(png); } catch { throw new Error('Não foi possível ler a imagem da assinatura.'); }
  const { m, w, h } = uprightMatrix(op.rect, pageRotation(page));
  // Cabe inteira na caixa, sem distorcer, centralizada.
  const k = Math.min(w / img.width, h / img.height);
  const dw = img.width * k, dh = img.height * k;
  const key = page.node.newXObject('Sig', img.ref);
  page.pushOperators(
    pushGraphicsState(), concatTransformationMatrix(...m),
    concatTransformationMatrix(dw, 0, 0, dh, (w - dw) / 2, (h - dh) / 2),
    drawObject(key), popGraphicsState(),
  );
}

export const formHandlers: HandlerMap = { formValue, stamp, image };

/**
 * G37: campo "pente" (comb, uma letra por casa) com caractere fora do BMP (emoji): o pdf-lib conta 2 unidades
 * UTF-16 por emoji e não desenha ("lineLength > cellCount"). Só para gerar a aparência, cada um desses caracteres
 * vira U+FFFD (1 unidade; nenhuma fonte embutida tem emoji, o desenho seria o glifo vazio de qualquer forma), e o
 * valor /V volta intacto logo depois. Devolve a função que restaura.
 */
function combSafeValues(fields: PDFField[]): () => void {
  const back: [PDFTextField, string][] = [];
  for (const f of fields) {
    if (!(f instanceof PDFTextField) || !f.isCombed()) continue;
    const v = f.getText(), max = f.getMaxLength();
    if (!v || max === undefined || v.length <= max) continue;
    back.push([f, v]);
    f.acroField.setValue(PDFHexString.fromText(v.replace(/[\u{10000}-\u{10FFFF}]/gu, '\uFFFD')));
  }
  return () => { for (const [f, v] of back) f.acroField.setValue(PDFHexString.fromText(v)); };
}

/**
 * Chamado uma vez no fim de applyEdits.
 * - Se algum campo foi preenchido (ou se vai achatar): gera as aparências (/AP) com a fonte que cobre TODO o texto
 *   (Helvetica, ou NotoSans/Literata embutida com subset), para o arquivo abrir igual em qualquer leitor. /NeedAppearances fica como o autor deixou.
 * - flattenForms: grava as aparências no conteúdo das páginas e remove os campos.
 */
export async function finalizeForms(doc: PDFDocument, ctx: ApplyCtx): Promise<void> {
  const filled = touched.has(doc);
  touched.delete(doc);
  if (!filled && !ctx.opts.flattenForms) return;
  if (!hasAcroForm(doc)) return;                      // nada para achatar
  const form = doc.getForm();
  const fields = form.getFields().filter(f => f.needsAppearancesUpdate());
  const text = fields.map(appearanceText).join('');
  let font = await fontFor(doc, text);
  const restore = combSafeValues(fields);
  try {
    try {
      form.updateFieldAppearances(font);
    } catch (e) {
      // Texto que a Helvetica não codifica: refaz com a fonte embutida que cobre o texto.
      if (font !== (await helveticaFor(doc))) throw new Error(`Não foi possível desenhar os campos: ${(e as Error).message}`);
      font = await embeddedFor(doc, await pickEmbedFile(text));
      form.updateFieldAppearances(font);
    }
  } finally {
    restore();
  }
  if (ctx.opts.flattenForms) form.flatten({ updateFieldAppearances: false });
}
