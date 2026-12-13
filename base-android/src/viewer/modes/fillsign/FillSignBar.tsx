/**
 * Barra inferior do modo Preencher e assinar: dica, desfazer/refazer, assinar, rubricar e Concluir.
 * Também hospeda (uma vez só) a folha de assinaturas pedida pela paleta ou por um campo de assinatura.
 */
import { useEffect, useState } from 'react';
import { Undo2, Redo2, Signature, PenLine, Check } from 'lucide-react';
import { db } from '../../../core/db';
import type { EditOp, Pt } from '../../../core/edit/ops';
import type { ViewerCtx } from '../../types';
import { Button, Dialog, IconButton } from '../../../ui/primitives';
import SignaturesSheet from './SignaturesSheet';
import { useFillSign } from './store';
import { rectAt } from './geom';
import { textoDePlataforma } from '../../../ui/plataforma.ts';
import type { SigImage, SigKind } from './signatures';

const HINT_KEY = 'fillsignHintShown';
/** Tamanho máximo (pontos) ao colocar: assinatura até 160×60, rubrica até 70×40. */
const MAX: Record<SigKind, [number, number]> = { signature: [160, 60], initials: [70, 40] };

export default function FillSignBar({ ctx }: { ctx: ViewerCtx }) {
  const { sign, set } = useFillSign();
  const [finish, setFinish] = useState(false);
  const [flatten, setFlatten] = useState(false);
  const [hasForm, setHasForm] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    ctx.pdf.getFieldObjects().then(f => alive && setHasForm(!!f && Object.keys(f).length > 0), () => {});
    return () => { alive = false; };
  }, [ctx.pdf]);
  /* ao sair do modo, limpa a interface pendente */
  useEffect(() => () => set({ palette: null, selected: null, editing: null, drag: null, sign: null }), [set]);

  const startSign = (kind: SigKind) => {
    const i = ctx.current;
    const vp = ctx.page(i)?.viewport;
    const center: Pt = vp ? (vp.convertToPdfPoint(vp.width / 2, vp.height / 2) as Pt) : [0, 0];
    set({ palette: null, selected: null, sign: { kind, pageIndex: i, pdfAt: center } });
  };

  const place = async (sig: SigImage) => {
    const req = sign; set({ sign: null });
    if (!req) return;
    const vp = ctx.page(req.pageIndex)?.viewport;
    if (!vp) { ctx.toast('Role até a página e tente de novo.', 'error'); return; }
    let rect = req.rect;
    if (!rect) {
      const [mw, mh] = MAX[req.kind];
      const k = Math.min(mw / sig.width, mh / sig.height);
      const at = vp.convertToViewportPoint(req.pdfAt[0], req.pdfAt[1]) as Pt;
      rect = rectAt(vp, at, sig.width * k, sig.height * k);
    }
    const op: EditOp = { id: crypto.randomUUID(), pageIndex: req.pageIndex, kind: 'image', rect, png: sig.png };
    ctx.push(op);
    set({ selected: op.id });
    try {
      if (!(await db.settings.get(HINT_KEY))) {
        ctx.toast('Arraste para posicionar. Depois de salvar, a assinatura fica fixa no documento.');
        await db.settings.put({ key: HINT_KEY, value: true });
      }
    } catch { /* só a dica */ }
  };

  const conclude = () => {
    set({ palette: null, selected: null, editing: null });
    if (!ctx.ops.length) { ctx.setMode('read'); return; }
    setFinish(true);
  };
  const save = async (asCopy: boolean) => {
    setSaving(true);
    try {
      await ctx.save({ asCopy, flattenForms: hasForm && flatten });
      setFinish(false);
      ctx.setMode('read');
    } finally { setSaving(false); }
  };
  const n = ctx.ops.length;

  return (
    <div className="border-t border-border bg-bg pb-[max(env(safe-area-inset-bottom),8px)] text-text">
      <p className="px-4 pt-2 text-xs text-text-muted">
        {hasForm
          ? textoDePlataforma('Toque num campo para preencher, ou numa área vazia para pôr texto, marca ou assinatura.', 'Clique num campo para preencher, ou numa área vazia para pôr texto, marca ou assinatura.')
          : textoDePlataforma('Toque na página para pôr texto, data, marca ou assinatura.', 'Clique na página para pôr texto, data, marca ou assinatura.')}
      </p>
      <div className="flex items-center gap-1 px-2 pt-1">
        <IconButton label="Desfazer" disabled={!ctx.canUndo} onClick={ctx.undo}><Undo2 className="h-5 w-5" /></IconButton>
        <IconButton label="Refazer" disabled={!ctx.canRedo} onClick={ctx.redo}><Redo2 className="h-5 w-5" /></IconButton>
        <IconButton label="Assinar" onClick={() => startSign('signature')}><Signature className="h-5 w-5" /></IconButton>
        <IconButton label="Rubricar" onClick={() => startSign('initials')}><PenLine className="h-5 w-5" /></IconButton>
        <span className="flex-1" />
        <Button onClick={conclude} icon={<Check className="h-4 w-4" />}>Concluir</Button>
      </div>

      {sign && <SignaturesSheet kind={sign.kind} onPick={place} onClose={() => set({ sign: null })} toast={ctx.toast} />}

      <Dialog open={finish} onClose={() => !saving && setFinish(false)} title="Salvar o documento?" dismiss={saving ? 'critico' : 'dispensavel'}
        actions={<>
          <Button variant="secondary" disabled={saving} onClick={() => setFinish(false)}>Continuar editando</Button>
          <Button variant="secondary" disabled={saving} onClick={() => save(true)}>Salvar cópia</Button>
          <Button loading={saving} onClick={() => save(false)}>Salvar</Button>
        </>}>
        <p>{n === 1 ? '1 alteração será gravada' : `${n} alterações serão gravadas`} no arquivo. Depois de salvar, textos, marcas e assinaturas ficam fixos no documento.</p>
        {hasForm && (
          <label className="mt-3 flex min-h-12 items-center gap-3 text-text">
            <input type="checkbox" className="h-5 w-5 accent-accent" checked={flatten} onChange={e => setFlatten(e.target.checked)} />
            Travar o formulário (os campos deixam de ser editáveis)
          </label>
        )}
      </Dialog>
    </div>
  );
}
