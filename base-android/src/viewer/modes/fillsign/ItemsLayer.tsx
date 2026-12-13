/**
 * Itens pendentes da página (marcas, texto, data, assinatura, rubrica): selecionar, mover, redimensionar,
 * editar o texto e apagar, com pointer events (dedo, caneta, mouse) e teclado. O desenho fica nos previews
 * (OpsLayer); aqui ficam a moldura, as alças e o editor de texto. Cada gesto concluído vira UM passo de desfazer.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import clsx from 'clsx';
import { Pencil, Trash2 } from 'lucide-react';
import type { PageViewport } from '../../../core/pdf/engine';
import type { EditOp, Rect } from '../../../core/edit/ops';
import type { ViewerCtx } from '../../types';
import { boxToRect, clampBox, fitTextSize, rectToBox, textSizePt, TEXT_FONT, LINE_H, type Box } from './geom';
import { useFillSign } from './store';
import { stampText } from './previews';

/** Itens deste modo: marcas e data (stamp), assinatura (image) e o texto livre (freeText, op do modo Comentar). */
type Item = Extract<EditOp, { kind: 'stamp' } | { kind: 'image' } | { kind: 'freeText' }>;
type TextItem = Extract<EditOp, { kind: 'stamp' } | { kind: 'freeText' }>;
const isItem = (o: EditOp): o is Item => o.kind === 'stamp' || o.kind === 'image' || o.kind === 'freeText';

export function itemLabel(op: Item): string {
  if (op.kind === 'image') return 'Assinatura';
  if (op.kind === 'freeText') return 'Texto';
  return { check: 'Marca de certo', cross: 'Marca de xis', dot: 'Ponto', line: 'Linha', date: 'Data', text: 'Texto' }[op.glyph];
}
const isText = (op: Item): op is TextItem => op.kind === 'freeText' || (op.kind === 'stamp' && (op.glyph === 'date' || op.glyph === 'text'));
const textOf = (op: TextItem) => (op.kind === 'freeText' ? op.text : stampText(op));
/** Folga interna do texto livre (a mesma do /AP da Nina: 2 pt). */
const FT_PAD = 2;
const MIN = 10;   // px
/** G67: alvo de toque mínimo (px), diretriz do Material/Android. */
const TOUCH = 48;
/** G20: pausa na digitação que já grava o texto. */
const LIVE_MS = 500;

type Corner = 'nw' | 'ne' | 'sw' | 'se';
interface Gesture { id: string; mode: 'move' | Corner; x: number; y: number; start: Box; moved: boolean; pointer: number }

function ItemFrame({ ctx, op, viewport }: { ctx: ViewerCtx; op: Item; viewport: PageViewport }) {
  const { selected, editing, drag, set } = useFillSign();
  const g = useRef<Gesture | null>(null);
  const rect = drag?.id === op.id ? drag.rect : op.rect;
  const box = rectToBox(rect, viewport);
  const isSel = selected === op.id;
  const keepAspect = !isText(op);   // texto: a caixa muda e a letra fica do mesmo tamanho

  const begin = (e: RPointerEvent, mode: Gesture['mode']) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    g.current = { id: op.id, mode, x: e.clientX, y: e.clientY, start: box, moved: false, pointer: e.pointerId };
    if (!isSel) set({ selected: op.id, editing: null, palette: null });
  };
  const moveTo = (e: RPointerEvent) => {
    const s = g.current; if (!s || s.pointer !== e.pointerId) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) < 4) return;
    s.moved = true;
    let b: Box;
    if (s.mode === 'move') b = { ...s.start, left: s.start.left + dx, top: s.start.top + dy };
    else {
      const right = s.start.left + s.start.width, bottom = s.start.top + s.start.height;
      const sx = s.mode.includes('e') ? 1 : -1, sy = s.mode.includes('s') ? 1 : -1;
      let w = Math.max(MIN, s.start.width + sx * dx), h = Math.max(MIN, s.start.height + sy * dy);
      if (keepAspect) { const k = Math.max(w / s.start.width, h / s.start.height); w = Math.max(MIN, s.start.width * k); h = Math.max(MIN, s.start.height * k); }
      b = { width: w, height: h, left: sx > 0 ? s.start.left : right - w, top: sy > 0 ? s.start.top : bottom - h };
    }
    set({ drag: { id: op.id, rect: boxToRect(clampBox(b, viewport), viewport) } });
  };
  const end = (e: RPointerEvent) => {
    const s = g.current; if (!s || s.pointer !== e.pointerId) return;
    g.current = null;
    const d = useFillSign.getState().drag;
    if (s.moved && d?.id === op.id) ctx.update(op.id, { rect: d.rect } as Partial<EditOp>);
    else if (!s.moved && isSel && s.mode === 'move' && isText(op)) set({ editing: op.id });
    set({ drag: null });
  };
  const cancel = () => { g.current = null; set({ drag: null }); };

  const nudge = (e: KeyboardEvent) => {
    const step = (e.shiftKey ? 10 : 1) * viewport.scale;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (d[e.key]) {
      e.preventDefault();
      const b = clampBox({ ...box, left: box.left + d[e.key][0], top: box.top + d[e.key][1] }, viewport);
      ctx.update(op.id, { rect: boxToRect(b, viewport) } as Partial<EditOp>);
    } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); ctx.remove(op.id); set({ selected: null }); }
    else if (e.key === 'Enter' && isText(op)) { e.preventDefault(); set({ editing: op.id }); }
    else if (e.key === 'Escape') set({ selected: null });
  };

  if (editing === op.id && isText(op)) return <TextEditor ctx={ctx} op={op} viewport={viewport} box={box} />;

  // G67: a área de arrastar/tocar tem pelo menos TOUCH px, mesmo para uma marca pequena (o desenho não muda)
  const padX = Math.max(4, (TOUCH - box.width) / 2), padY = Math.max(4, (TOUCH - box.height) / 2);

  const handle = (c: Corner) => (
    <span key={c} aria-hidden onPointerDown={e => begin(e, c)} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={cancel}
      className={clsx('absolute flex h-12 w-12 touch-none items-center justify-center',
        c[0] === 'n' ? '-top-6' : '-bottom-6', c[1] === 'w' ? '-left-6' : '-right-6',
        c === 'nw' || c === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize')}>
      <span className="h-3.5 w-3.5 rounded-full border-2 border-bg bg-accent shadow-card" />
    </span>
  );

  return (
    <div className="pointer-events-auto absolute" style={box}>
      {/* o preview do texto livre (modo Comentar) não segue o arraste: mostra o texto aqui enquanto arrasta */}
      {drag?.id === op.id && op.kind === 'freeText' && (
        <div className="pdf-paper pointer-events-none absolute inset-0 overflow-visible whitespace-pre-wrap opacity-90"
          style={{ font: `${op.size * viewport.scale}px/${LINE_H} ${TEXT_FONT}`, padding: FT_PAD * viewport.scale, color: 'var(--annot-ink-black)' }}>{op.text}</div>
      )}
      <div role="button" tabIndex={0} aria-pressed={isSel}
        aria-label={`${itemLabel(op)}${isText(op) ? `: ${textOf(op)}` : ''}. Arraste para mover; setas movem, Delete apaga${isText(op) ? ', Enter edita' : ''}.`}
        onPointerDown={e => begin(e, 'move')} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={cancel}
        onKeyDown={nudge} onFocus={() => !isSel && set({ selected: op.id, palette: null })}
        style={{ inset: `-${padY}px -${padX}px` }}
        className={clsx('absolute cursor-move touch-none rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent',
          isSel ? 'outline-dashed outline-2 outline-accent' : 'hover:outline-dashed hover:outline-1 hover:outline-accent/60')} />
      {isSel && !drag && <>
        {(['nw', 'ne', 'sw', 'se'] as Corner[]).map(handle)}
        <div className={clsx('absolute left-1/2 flex -translate-x-1/2 gap-1 rounded-full bg-bg p-0.5 shadow-pop', box.top > 64 ? '-top-16' : '-bottom-16')}>
          {isText(op) && <button aria-label="Editar texto" onClick={() => set({ editing: op.id })}
            className="flex h-12 w-12 items-center justify-center rounded-full text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent active:bg-surface-2"><Pencil className="h-5 w-5" /></button>}
          <button aria-label={`Apagar ${itemLabel(op).toLowerCase()}`} onClick={() => { ctx.remove(op.id); set({ selected: null }); }}
            className="flex h-12 w-12 items-center justify-center rounded-full text-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent active:bg-surface-2"><Trash2 className="h-5 w-5" /></button>
        </div>
      </>}
    </div>
  );
}

let editSeq = 0;
/** Chave de junção do texto livre recém-criado: a paleta (FillSignOverlay) usa no push e o editor nas gravações. */
export const newItemKey = (id: string) => `item:${id}:novo`;

/** Editor de texto no lugar: o tamanho da letra se mantém e a caixa cresce com o texto. */
function TextEditor({ ctx, op, viewport, box }: { ctx: ViewerCtx; op: TextItem; viewport: PageViewport; box: Box }) {
  const set = useFillSign(s => s.set);
  // o texto e o glifo de quando a edição começou (as gravações ao vivo mudam a op durante a edição)
  const [{ initial, initialGlyph }] = useState(() => ({ initial: textOf(op), initialGlyph: op.kind === 'stamp' ? op.glyph : null }));
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const scale = viewport.scale;
  const pad = op.kind === 'freeText' ? FT_PAD : 0;
  // tamanho em pontos: o do texto livre, ou o que o handler da data usaria para esta caixa
  const [sizePt] = useState(() => (op.kind === 'freeText' ? op.size : initial ? Math.min(fitTextSize(initial, box.width / scale, box.height / scale), 200) : 12));
  const fit = (t: string): [number, number] => { const [w, h] = textSizePt(t, sizePt); return [Math.max(w + 2 * pad, op.kind === 'freeText' ? box.width / scale : 0), h + 2 * pad]; };
  const [wPt, hPt] = fit(text);
  const liveBox = clampBox({ left: box.left, top: box.top, width: wPt * scale, height: hPt * scale }, viewport);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);

  /*
   * G20: o texto vira op durante a digitação (após LIVE_MS de pausa) e ao desmontar (página virtualizada, troca de
   * modo), não só no blur. Os refs guardam o ctx/op/texto mais recentes para o temporizador e o desmontar.
   */
  // D69/D70: todas as gravações desta edição usam a mesma chave e viram UM passo de desfazer
  // texto livre recém-criado (vazio): mesma chave do push da paleta (newItemKey), criar + digitar = um passo
  const live = useRef({ ctx, op, text, ended: false, key: op.kind === 'freeText' && !op.text ? newItemKey(op.id) : `item:${op.id}:${++editSeq}` });
  live.current.ctx = ctx; live.current.op = op; live.current.text = text;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  /** Grava o texto t (sem espaço no fim). final: vazio apaga o item; durante a digitação, vazio só espera. */
  const write = (t0: string, final: boolean) => {
    const { ctx: c, op: o } = live.current;
    const t = t0.replace(/\s+$/, '');
    if (!t.trim()) { if (final) { c.remove(o.id); set({ selected: null }); } return; }
    const [w, h] = fit(t);
    const rect: Rect = boxToRect(clampBox({ left: box.left, top: box.top, width: w * scale, height: h * scale }, viewport), viewport);
    // G79/D11: data cujo texto foi editado passa a ser texto ('text'); 'date'+text antigo continua sendo lido
    // (Esc volta ao texto original: volta também a ser 'date')
    const want = initialGlyph === 'date' ? (t === initial ? 'date' : 'text') : null;
    const glyph = o.kind === 'stamp' && want && o.glyph !== want ? { glyph: want } : {};
    if (t !== o.text || 'glyph' in glyph || rect.some((v, i) => Math.abs(v - o.rect[i]) > 0.01)) c.update(o.id, { text: t, rect, ...glyph } as Partial<EditOp>, { coalesce: live.current.key });
  };
  const done = () => {
    clearTimeout(timer.current);
    if (live.current.ended) return;
    live.current.ended = true;
    set({ editing: null });
    write(live.current.text, true);
  };
  useEffect(() => () => { done(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps -- só ao desmontar
  const onChange = (t: string) => {
    setText(t); live.current.text = t;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => write(live.current.text, false), LIVE_MS);
  };
  return (
    <textarea ref={ref} value={text} aria-label="Texto" rows={1} spellCheck
      onChange={e => onChange(e.target.value)} onBlur={done}
      onKeyDown={e => { if (e.key === 'Escape') { setText(initial); live.current.text = initial; requestAnimationFrame(() => ref.current?.blur()); } }}
      className="pdf-paper pointer-events-auto absolute z-10 resize-none overflow-hidden whitespace-pre p-0 outline outline-2 outline-accent"
      style={{ ...liveBox, minWidth: 24, padding: pad * scale, font: `${sizePt * scale}px/${LINE_H} ${TEXT_FONT}`, color: 'var(--annot-ink-black)' }} />
  );
}

export default function ItemsLayer({ ctx, pageIndex, viewport }: { ctx: ViewerCtx; pageIndex: number; viewport: PageViewport }) {
  const items = ctx.ops.filter((o): o is Item => o.pageIndex === pageIndex && isItem(o));
  return <>{items.map(op => <ItemFrame key={op.id} ctx={ctx} op={op} viewport={viewport} />)}</>;
}
