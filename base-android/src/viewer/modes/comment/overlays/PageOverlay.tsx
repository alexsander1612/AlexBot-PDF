/**
 * Sobreposição de cada página no modo Comentar. Muda conforme a ferramenta:
 * O PageView põe o overlay num invólucro com pointer-events:none herdado (ata 1, D4): só os elementos
 * que captam o toque levam `pointer-events-auto`.
 * - destacar/sublinhar/riscar: não pega o toque (a camada de texto do pdf.js faz a seleção);
 * - nota: toque marca o lugar e abre o diálogo (na barra);
 * - texto: arrastar (ou tocar) cria a caixa e abre o editor no lugar;
 * - caneta: pointer events, com pressão quando é caneta de verdade;
 * - borracha: apaga ops pendentes ou marca anotações salvas para apagar (deleteAnnot).
 */
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { ViewerCtx } from '../../../types';
import type { PageViewport } from '../../../../core/pdf/engine';
import type { Pt, Rect } from '../../../../core/edit/ops';
import { useComment, colorRgb, inkWidths, newId } from '../store';
import { useSavedPage } from '../saved';
import { hitsOp, hitsSaved } from '../geom';
import TextBoxEditor from './TextBoxEditor';

type Props = { ctx: ViewerCtx; pageIndex: number; viewport: PageViewport };

const local = (e: { clientX: number; clientY: number; currentTarget: Element }): Pt => {
  const b = e.currentTarget.getBoundingClientRect();
  return [e.clientX - b.left, e.clientY - b.top];
};

export default function CommentOverlay(props: Props) {
  const tool = useComment(s => s.tool);
  switch (tool) {
    case 'note': return <NoteCapture {...props} />;
    case 'text': return <TextCapture {...props} />;
    case 'ink': return <InkCapture {...props} />;
    case 'eraser': return <EraserCapture {...props} />;
    default: return null; // ferramentas de seleção de texto
  }
}

/* ---------- nota ---------- */
function NoteCapture({ pageIndex, viewport }: Props) {
  const setNoteDraft = useComment(s => s.setNoteDraft);
  return (
    <div className="pointer-events-auto absolute inset-0 z-[2] cursor-crosshair" role="button" tabIndex={0}
      aria-label={`Colocar nota na página ${pageIndex + 1}`}
      onClick={e => { const [x, y] = local(e); const [px, py] = viewport.convertToPdfPoint(x, y); setNoteDraft({ pageIndex, at: [px, py] }); }}
      onKeyDown={e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault(); // pelo teclado: nota no centro da página
        const [px, py] = viewport.convertToPdfPoint(viewport.width / 2, viewport.height / 2);
        setNoteDraft({ pageIndex, at: [px, py] });
      }} />
  );
}

/* ---------- caixa de texto ---------- */
function TextCapture({ ctx, pageIndex, viewport }: Props) {
  const { textDraft, setTextDraft } = useComment();
  const [drag, setDrag] = useState<{ a: Pt; b: Pt } | null>(null);
  const mine = textDraft?.pageIndex === pageIndex ? textDraft : null;

  const toPdfRect = (a: Pt, b: Pt): Rect => {
    const [ax, ay] = viewport.convertToPdfPoint(a[0], a[1]);
    const [bx, by] = viewport.convertToPdfPoint(b[0], b[1]);
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  };
  const up = () => {
    if (!drag) return;
    let { a, b } = drag;
    if (Math.abs(b[0] - a[0]) < 24 || Math.abs(b[1] - a[1]) < 16) {
      // toque simples: caixa padrão a partir do ponto, sem sair da página
      const w = Math.min(200 * viewport.scale, viewport.width), h = 40 * viewport.scale;
      a = [Math.min(a[0], viewport.width - w), Math.min(a[1], viewport.height - h)];
      b = [a[0] + w, a[1] + h];
    }
    setDrag(null);
    setTextDraft({ pageIndex, rect: toPdfRect(a, b) });
  };

  return (
    <>
      {!textDraft && (
        <div className="pointer-events-auto absolute inset-0 z-[2] cursor-crosshair touch-none" aria-hidden
          onPointerDown={e => { if (!e.isPrimary) return; e.currentTarget.setPointerCapture(e.pointerId); const p = local(e); setDrag({ a: p, b: p }); }}
          onPointerMove={e => drag && setDrag({ a: drag.a, b: local(e) })}
          onPointerUp={up} onPointerCancel={() => setDrag(null)} />
      )}
      {drag && (
        <div className="pointer-events-none absolute z-[3] rounded-sm border-2 border-dashed border-accent" style={{
          left: Math.min(drag.a[0], drag.b[0]), top: Math.min(drag.a[1], drag.b[1]),
          width: Math.abs(drag.b[0] - drag.a[0]), height: Math.abs(drag.b[1] - drag.a[1]),
        }} />
      )}
      {mine && <TextBoxEditor ctx={ctx} draft={mine} viewport={viewport} onDone={() => setTextDraft(null)} />}
    </>
  );
}

/* ---------- caneta ---------- */
function InkCapture({ ctx, pageIndex, viewport }: Props) {
  const { color, level } = useComment();
  const [pts, setPts] = useState<Pt[]>([]);
  const stroke = useRef<{ id: number; pts: Pt[]; pressure: number[]; pen: boolean } | null>(null);
  const pointers = useRef(new Set<number>());
  const base = inkWidths[level];
  const css = `rgb(${colorRgb(color).map(v => Math.round(v * 255)).join(' ')})`;

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.add(e.pointerId);
    if (pointers.current.size > 1) { stroke.current = null; setPts([]); return; } // dois dedos: não é desenho
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = local(e);
    stroke.current = { id: e.pointerId, pts: [p], pressure: [e.pressure], pen: e.pointerType === 'pen' };
    setPts([p]);
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const s = stroke.current; if (!s || s.id !== e.pointerId) return;
    const evs = (e.nativeEvent.getCoalescedEvents?.() ?? []) as PointerEvent[];
    const b = e.currentTarget.getBoundingClientRect();
    for (const ev of evs.length ? evs : [e.nativeEvent]) {
      const p: Pt = [ev.clientX - b.left, ev.clientY - b.top];
      const last = s.pts[s.pts.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1) continue;
      s.pts.push(p); s.pressure.push(ev.pressure);
    }
    setPts(s.pts.slice());
  };
  const end = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const s = stroke.current; if (!s || s.id !== e.pointerId) return;
    stroke.current = null; setPts([]);
    if (e.type === 'pointercancel') return;
    const avg = s.pressure.reduce((a, b) => a + (b || 0.5), 0) / s.pressure.length;
    const width = s.pen ? base * (0.6 + 0.8 * avg) : base; // caneta: a pressão média ajusta a espessura do traço
    const path = s.pts.map(([x, y]) => { const [px, py] = viewport.convertToPdfPoint(x, y); return [px, py] as Pt; });
    ctx.push({ id: newId(), kind: 'ink', pageIndex, paths: [path], color: colorRgb(color), width, author: ctx.settings.author });
  };

  const d = pts.length ? `M${pts.map(p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L')}` : '';
  return (
    <div className="pointer-events-auto absolute inset-0 z-[2] cursor-crosshair touch-none" aria-label={`Desenhar na página ${pageIndex + 1}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {d && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          <path d={pts.length === 1 ? `${d} l0.01 0` : d} fill="none" stroke={css} strokeWidth={base * viewport.scale} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
}

/* ---------- borracha ---------- */
function EraserCapture({ ctx, pageIndex, viewport }: Props) {
  const saved = useSavedPage(ctx.pdf, pageIndex);
  const rememberRects = useComment(s => s.rememberRects);
  const gesture = useRef<Set<string> | null>(null);

  const eraseAt = (x: number, y: number) => {
    const done = gesture.current ?? new Set<string>();
    const [px, py] = viewport.convertToPdfPoint(x, y);
    const p: Pt = [px, py];
    const tol = 10 / viewport.scale; // ~10 px na tela
    // 1) ops pendentes desta página (a mais nova primeiro)
    const pending = ctx.ops.filter(o => o.pageIndex === pageIndex && !done.has(o.id));
    for (let i = pending.length - 1; i >= 0; i--) {
      if (hitsOp(pending[i], p, tol)) { done.add(pending[i].id); ctx.remove(pending[i].id); return; }
    }
    // 2) anotações salvas: viram deleteAnnot (somem do arquivo ao salvar)
    const marked = new Set(ctx.ops.flatMap(o => (o.kind === 'deleteAnnot' ? [o.annotId] : [])));
    for (let i = saved.length - 1; i >= 0; i--) {
      const a = saved[i];
      if (marked.has(a.id) || done.has(a.id) || !hitsSaved(a, p, tol)) continue;
      done.add(a.id);
      rememberRects({ [a.id]: a.rect });
      ctx.push({ id: newId(), kind: 'deleteAnnot', pageIndex, annotId: a.id });
      ctx.toast('A anotação some do arquivo quando você salvar.');
      return;
    }
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-[2] cursor-cell touch-none" aria-label={`Apagar anotações da página ${pageIndex + 1}`}
      onPointerDown={e => { if (!e.isPrimary) return; e.currentTarget.setPointerCapture(e.pointerId); gesture.current = new Set(); const [x, y] = local(e); eraseAt(x, y); }}
      onPointerMove={e => { if (!gesture.current) return; const [x, y] = local(e); eraseAt(x, y); }}
      onPointerUp={() => { gesture.current = null; }} onPointerCancel={() => { gesture.current = null; }} />
  );
}
