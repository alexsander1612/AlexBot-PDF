/**
 * Organizar páginas (girar, apagar, reordenar, inserir em branco, extrair) e dividir. Dono: WP4.
 * Núcleo puro: roda no worker e no node (testes). Imports relativos com ".ts" (ver plano, seção 5).
 *
 * Estratégia: o documento é alterado NO LUGAR (preserva sumário, formulário, nomes, metadados e links internos
 * entre páginas que ficam). A árvore de páginas vira uma lista plana; referências a páginas apagadas viram null;
 * e, antes de salvar, tudo o que ficou inalcançável é removido (extrair 1 página de um PDF grande gera um arquivo pequeno).
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFPageLeaf, PDFRef, PDFStream } from '@cantoo/pdf-lib';
import type { PDFObject } from '@cantoo/pdf-lib';
import type { ApplyOpts, PageSpec } from '../ops.ts';
import { openSrc, pruneUnreachable } from './source.ts';
import { saveKeepingPassword } from './security.ts';
import { rotationOf } from './rotation.ts';

export { openSrc, pruneUnreachable } from './source.ts';

/** Troca, em todos os objetos do arquivo, referências "mortas": em dicionário a chave sai; em array vira null. */
function dropRefs(doc: PDFDocument, dead: Set<PDFRef>) {
  if (!dead.size) return;
  const visit = (o: PDFObject) => {
    const dict = o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined;
    if (dict) {
      for (const [k, v] of dict.entries()) {
        if (v instanceof PDFRef && dead.has(v)) dict.delete(k);
        else if (!(v instanceof PDFRef)) visit(v);
      }
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const v = o.get(i);
        if (v instanceof PDFRef && dead.has(v)) o.set(i, PDFNull);
        else if (!(v instanceof PDFRef)) visit(v);
      }
    }
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) visit(obj);
}

function annotRefs(leaf: PDFDict): PDFRef[] {
  const a = leaf.lookup(PDFName.of('Annots'));
  if (!(a instanceof PDFArray)) return [];
  const out: PDFRef[] = [];
  for (let i = 0; i < a.size(); i++) { const r = a.get(i); if (r instanceof PDFRef) out.push(r); }
  return out;
}

/* ------------------------------------------------------------------ organizar */

const MAX_SIDE = 14400; // limite de tamanho de página do PDF (pontos)
// giro do usuário (PageSpec.rotate) somado ao da página: os dois já são múltiplos de 90 vindos da tela; o round só
// protege contra um valor estranho vindo de fora (a base da página já sai normalizada por rotationOf, G39)
const norm90 = (n: number) => (((Math.round(n / 90) * 90) % 360) + 360) % 360;

/** Duplica uma página que já está na saída (mesmo conteúdo e recursos; anotações copiadas). */
function duplicatePage(doc: PDFDocument, leaf: PDFPageLeaf): PDFRef {
  const ctx = doc.context;
  const copy = leaf.clone(ctx);
  copy.delete(PDFName.of('Annots'));
  const ref = ctx.register(copy);
  const src = annotRefs(leaf);
  if (src.length) {
    const map = new Map<PDFRef, PDFRef>();
    const clones: [PDFDict, PDFRef][] = [];
    for (const r of src) {
      const d = ctx.lookup(r);
      if (!(d instanceof PDFDict)) continue;
      const c = d.clone(ctx);
      const nr = ctx.register(c);
      clones.push([c, nr]);
      map.set(r, nr);
    }
    for (const [c, nr] of clones) {
      // Popup, IRT etc. apontam para as cópias; /P aponta para a página nova
      for (const [k, v] of c.entries()) if (v instanceof PDFRef && map.has(v)) c.set(k, map.get(v)!);
      if (c.has(PDFName.of('P'))) c.set(PDFName.of('P'), ref);
      // widget com campo pai: vira mais um "filho" do mesmo campo (o valor fica compartilhado, como nos leitores comuns)
      const parent = c.get(PDFName.of('Parent'));
      if (c.get(PDFName.of('Subtype')) === PDFName.of('Widget') && parent instanceof PDFRef) {
        const pd = ctx.lookup(parent);
        const kids = pd instanceof PDFDict ? pd.lookup(PDFName.of('Kids')) : undefined;
        if (kids instanceof PDFArray) kids.push(nr);
      }
    }
    copy.set(PDFName.of('Annots'), ctx.obj([...map.values()]));
  }
  return ref;
}

/** Tira do /AcroForm os campos (ou filhos de campo) cujos widgets estavam só em páginas apagadas. */
function pruneFields(doc: PDFDocument, deadAnnots: Set<PDFRef>, keptAnnots: Set<PDFRef>) {
  const acro = doc.catalog.lookup(PDFName.of('AcroForm'));
  if (!(acro instanceof PDFDict)) return;
  const fields = acro.lookup(PDFName.of('Fields'));
  if (!(fields instanceof PDFArray)) return;
  const ctx = doc.context;
  const keep = (ref: PDFObject, depth: number): boolean => {
    if (!(ref instanceof PDFRef) || depth > 32) return true;
    const d = ctx.lookup(ref);
    if (!(d instanceof PDFDict)) return true;
    const kids = d.lookup(PDFName.of('Kids'));
    if (kids instanceof PDFArray && kids.size()) {
      const next = kids.asArray().filter(k => keep(k, depth + 1));
      if (next.length !== kids.size()) d.set(PDFName.of('Kids'), ctx.obj(next));
      return next.length > 0;
    }
    return !(deadAnnots.has(ref) && !keptAnnots.has(ref));
  };
  const next = fields.asArray().filter(f => keep(f, 0));
  if (next.length !== fields.size()) acro.set(PDFName.of('Fields'), ctx.obj(next));
}

/**
 * Monta um PDF com as páginas na ordem de `pages`:
 * - `{src, rotate}`: página `src` (base 0) do original; `rotate` é um giro ADICIONAL (horário) ao que a página já tem;
 * - `{blank: [largura, altura]}`: página em branco (pontos).
 * A mesma página pode aparecer mais de uma vez (as cópias compartilham conteúdo). Recusa resultado sem páginas.
 */
export async function reorganizeImpl(bytes: Uint8Array, pages: PageSpec[], o: ApplyOpts = {}): Promise<Uint8Array> {
  if (!Array.isArray(pages) || pages.length === 0) throw new Error('O resultado precisa ter pelo menos uma página.');
  const doc = await openSrc(bytes, o.password);
  const ctx = doc.context;
  const orig = doc.getPages();
  const n = orig.length;
  for (const s of pages) {
    if ('blank' in s) {
      const [w, h] = s.blank ?? [];
      if (!(w >= 3 && h >= 3 && w <= MAX_SIDE && h <= MAX_SIDE)) throw new Error('Tamanho de página em branco inválido.');
    } else if (!Number.isInteger(s.src) || s.src < 0 || s.src >= n) {
      throw new Error(`A página ${Number(s.src) + 1} não existe neste PDF (ele tem ${n}).`);
    }
  }

  const used = new Set<number>();
  for (const s of pages) if (!('blank' in s)) used.add(s.src);
  const dead = new Set<PDFRef>(orig.filter((_, i) => !used.has(i)).map(p => p.ref));
  const deadAnnots = new Set<PDFRef>();
  for (const p of orig) if (dead.has(p.ref)) for (const a of annotRefs(p.node)) deadAnnots.add(a);

  // herança: Resources/MediaBox/CropBox/Rotate passam para cada página que fica (os nós intermediários vão sumir)
  for (const i of used) {
    const leaf = orig[i].node;
    for (const key of PDFPageLeaf.InheritableEntries) {
      const k = PDFName.of(key);
      if (!leaf.get(k)) { const v = leaf.getInheritableAttribute(k); if (v) leaf.set(k, v); }
    }
  }
  const rotation = orig.map(rotationOf); // G39: o mesmo giro que o pdf.js mostra (inválido = 0, sem arredondar)

  const out: PDFRef[] = [];
  const placed = new Set<number>();
  for (const s of pages) {
    let ref: PDFRef; let leaf: PDFDict;
    if ('blank' in s) {
      const page = doc.addPage([s.blank[0], s.blank[1]]);
      ref = page.ref; leaf = page.node;
      leaf.set(PDFName.of('Rotate'), PDFNumber.of(0));
    } else {
      if (!placed.has(s.src)) { placed.add(s.src); ref = orig[s.src].ref; }
      else ref = duplicatePage(doc, orig[s.src].node);
      leaf = ctx.lookup(ref, PDFDict);
      const angle = norm90(rotation[s.src] + (s.rotate ?? 0));
      if (angle) leaf.set(PDFName.of('Rotate'), PDFNumber.of(angle)); else leaf.delete(PDFName.of('Rotate'));
    }
    out.push(ref);
  }

  // árvore plana: raiz /Pages com todas as folhas; nada é herdado da raiz
  const rootRef = doc.catalog.get(PDFName.of('Pages'));
  if (!(rootRef instanceof PDFRef)) throw new Error('Estrutura de páginas inesperada neste PDF.');
  const root = ctx.lookup(rootRef, PDFDict);
  for (const key of PDFPageLeaf.InheritableEntries) root.delete(PDFName.of(key));
  root.set(PDFName.of('Kids'), ctx.obj(out));
  root.set(PDFName.of('Count'), PDFNumber.of(out.length));
  for (const r of out) ctx.lookup(r, PDFDict).set(PDFName.of('Parent'), rootRef);

  const keptAnnots = new Set<PDFRef>();
  for (const r of out) for (const a of annotRefs(ctx.lookup(r, PDFDict))) keptAnnots.add(a);
  pruneFields(doc, deadAnnots, keptAnnots);
  dropRefs(doc, dead);
  pruneUnreachable(doc);
  return saveKeepingPassword(doc, o.password, () => doc.save({ useObjectStreams: true })); // D9: protegido continua protegido
}

/** Divide em vários PDFs; cada parte é uma lista de páginas (base 0). Usado nos testes; a interface usa splitPdf (worker). */
export async function splitImpl(bytes: Uint8Array, parts: number[][], o: ApplyOpts = {}): Promise<Uint8Array[]> {
  if (!parts.length) throw new Error('Nenhuma parte para gerar.');
  const outs: Uint8Array[] = [];
  for (const p of parts) outs.push(await reorganizeImpl(bytes, p.map(src => ({ src })), o));
  return outs;
}
