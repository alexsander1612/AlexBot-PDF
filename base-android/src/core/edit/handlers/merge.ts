/**
 * Juntar PDFs. Dono: WP4.
 * Cada arquivo pode ter a sua senha. As páginas são copiadas com anotações; links internos e o /P das anotações
 * passam a apontar para as páginas novas (sem cópias órfãs de página). Os campos de formulário entram no /AcroForm
 * do resultado; campo com o mesmo nome em arquivos diferentes é renomeado ("nome_2") para os valores não se misturarem.
 * A tela avisa o usuário desses nomes antes (ver duplicateFieldNames, na tela de Juntar).
 */
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFObjectCopier, PDFPage, PDFRef, PDFString } from '@cantoo/pdf-lib';
import { openSrc, pruneUnreachable } from './source.ts';
import { ptError } from '../errors.ts';
import { stripActive } from './sanitize.ts';

type Copier = { copy<T>(o: T): T; traversedObjects: Map<unknown, unknown> };

const fieldName = (d: PDFDict): string | undefined => {
  const t = d.lookup(PDFName.of('T'));
  return t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : undefined;
};

export async function mergeImpl(inputs: { bytes: Uint8Array; password?: string }[]): Promise<Uint8Array> {
  if (!Array.isArray(inputs) || inputs.length < 2) throw new Error('Escolha pelo menos dois arquivos para juntar.');
  const out = await PDFDocument.create({ updateMetadata: false }); // G53: sem produtor do pdf-lib nem datas; o produtor neutro vem do stripActive
  const ctx = out.context;
  const fields: PDFRef[] = [];
  const names = new Set<string>();
  let dr: PDFDict | undefined; let da: unknown; let needAppearances = false;

  for (let k = 0; k < inputs.length; k++) {
    let src: PDFDocument;
    try { src = await openSrc(inputs[k].bytes, inputs[k].password); }
    catch (e) { throw new Error(`Arquivo ${k + 1}: ${ptError(e)}`); }
    const copier = PDFObjectCopier.for(src.context, ctx) as unknown as Copier;
    const pages = src.getPages();
    // mapeia antes as referências às páginas: /P das anotações e destinos de links caem nas páginas novas
    const refs = pages.map(p => { const r = ctx.nextRef(); copier.traversedObjects.set(p.ref, r); return r; });
    pages.forEach((p, i) => {
      const leaf = copier.copy(p.node);
      ctx.assign(refs[i], leaf);
      out.addPage(PDFPage.of(leaf, refs[i], out));
    });

    const acro = src.catalog.lookup(PDFName.of('AcroForm'));
    if (acro instanceof PDFDict) {
      const f = acro.lookup(PDFName.of('Fields'));
      if (f instanceof PDFArray) {
        for (const ref of f.asArray()) {
          if (!(ref instanceof PDFRef)) continue;
          const nr = copier.copy(ref);
          const d = ctx.lookup(nr);
          if (!(d instanceof PDFDict)) continue;
          const name = fieldName(d);
          if (name !== undefined) {
            let unique = name;
            for (let i = 2; names.has(unique); i++) unique = `${name}_${i}`;
            if (unique !== name) d.set(PDFName.of('T'), PDFHexString.fromText(unique));
            names.add(unique);
          }
          if (!fields.includes(nr)) fields.push(nr);
        }
      }
      // recursos padrão do formulário (fontes do /DA): junta sem sobrescrever
      const sdr = acro.lookup(PDFName.of('DR'));
      if (sdr instanceof PDFDict) {
        const cdr = copier.copy(sdr) as PDFDict;
        if (!dr) dr = cdr;
        else {
          const fonts = dr.lookup(PDFName.of('Font')); const extra = cdr.lookup(PDFName.of('Font'));
          if (fonts instanceof PDFDict && extra instanceof PDFDict) for (const [key, v] of extra.entries()) if (!fonts.has(key)) fonts.set(key, v);
        }
      }
      if (!da && acro.get(PDFName.of('DA'))) da = copier.copy(acro.get(PDFName.of('DA')));
      if (acro.lookup(PDFName.of('NeedAppearances')) === PDFBool.True) needAppearances = true;
    }
  }

  if (fields.length) {
    const form = ctx.obj({ Fields: fields }) as PDFDict;
    if (dr) form.set(PDFName.of('DR'), dr);
    if (da) form.set(PDFName.of('DA'), da as PDFString);
    if (needAppearances) form.set(PDFName.of('NeedAppearances'), PDFBool.True);
    out.catalog.set(PDFName.of('AcroForm'), ctx.register(form));
  }
  stripActive(out); // D29/D36(b): o resultado não leva JavaScript nem ações ativas das entradas
  pruneUnreachable(out);
  return out.save({ useObjectStreams: true });
}
