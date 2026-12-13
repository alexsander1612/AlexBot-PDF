/**
 * Campos AcroForm editáveis por cima da página: elementos de formulário de verdade (input, textarea, select)
 * nos retângulos dos widgets, lidos com page.getAnnotations(). Só usa DADOS dos widgets (nome, tipo, valor,
 * opções, retângulo): nunca HTML, scripts ou ações do PDF. Cada mudança vira uma op formValue (pageIndex -1).
 * Os campos são opacos (papel branco) para cobrir a aparência antiga desenhada no canvas.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import clsx from 'clsx';
import { PenLine } from 'lucide-react';
import type { PDFDocumentProxy, PageViewport } from '../../../core/pdf/engine';
import type { EditOp, Rect } from '../../../core/edit/ops';
import type { ViewerCtx } from '../../types';
import { rectToBox } from './geom';
import { useFillSign } from './store';

const FF = { READONLY: 1, MULTILINE: 1 << 12, PASSWORD: 1 << 13, EDIT: 1 << 18, MULTISELECT: 1 << 21 };

export interface Widget {
  id: string; name: string; label: string; rect: Rect;
  type: 'text' | 'checkbox' | 'radio' | 'combo' | 'list' | 'signature';
  readOnly: boolean; multiline: boolean; password: boolean; comb: boolean; maxLen: number;
  /** checkbox: valor de exportação; rádio: estado "ligado" deste widget. */
  onValue: string;
  options: { value: string; label: string }[];
  editable: boolean; multiSelect: boolean;
  /** Valor original no arquivo: texto/opção, ou true/false para caixa e rádio. */
  original: string | boolean;
  fontSize: number; align: 0 | 1 | 2;
}

type Annot = Record<string, unknown> & { subtype?: string; fieldType?: string; rect?: number[] };
const str = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');

/** Converte o dado do pdf.js num Widget (null = não é campo que se preenche aqui). */
function toWidget(a: Annot): Widget | null {
  if (a.subtype !== 'Widget' || a.hidden || !a.fieldName || !Array.isArray(a.rect)) return null;
  const flags = Number(a.fieldFlags) || 0;
  const base = {
    id: String(a.id), name: String(a.fieldName), label: String(a.alternativeText || a.fieldName),
    rect: a.rect.slice(0, 4) as Rect, readOnly: !!a.readOnly || !!(flags & FF.READONLY),
    multiline: false, password: false, comb: false, maxLen: 0, onValue: '', options: [], editable: false, multiSelect: false,
    fontSize: Number((a.defaultAppearanceData as { fontSize?: number } | undefined)?.fontSize) || 0,
    align: ([0, 1, 2].includes(Number(a.textAlignment)) ? Number(a.textAlignment) : 0) as 0 | 1 | 2,
  };
  switch (a.fieldType) {
    case 'Tx':
      return { ...base, type: 'text', multiline: !!a.multiLine, password: !!(flags & FF.PASSWORD), comb: !!a.comb,
        maxLen: Number(a.maxLen) || 0, original: str(a.fieldValue) };
    case 'Btn':
      if (a.pushButton) return null;
      if (a.checkBox) return { ...base, type: 'checkbox', onValue: String(a.exportValue ?? 'Yes'), original: !!a.fieldValue && a.fieldValue !== 'Off' && a.fieldValue === a.exportValue };
      if (a.radioButton) return { ...base, type: 'radio', onValue: String(a.buttonValue ?? ''), original: a.fieldValue === a.buttonValue };
      return null;
    case 'Ch': {
      const options = (Array.isArray(a.options) ? a.options : []).map((o: { exportValue?: unknown; displayValue?: unknown }) => ({
        value: String(o.exportValue ?? o.displayValue ?? ''), label: String(o.displayValue ?? o.exportValue ?? ''),
      }));
      return { ...base, type: a.combo ? 'combo' : 'list', options, editable: !!(flags & FF.EDIT), multiSelect: !!(flags & FF.MULTISELECT), original: str(a.fieldValue) };
    }
    case 'Sig':
      return { ...base, type: 'signature', original: '' };
    default:
      return null;
  }
}

/* cache por documento e página */
const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<Widget[]>>>();
export function widgetsOf(pdf: PDFDocumentProxy, pageIndex: number): Promise<Widget[]> {
  let m = cache.get(pdf);
  if (!m) { m = new Map(); cache.set(pdf, m); }
  let p = m.get(pageIndex);
  if (!p) {
    p = pdf.getPage(pageIndex + 1).then(pg => pg.getAnnotations({ intent: 'display' })).then(list => (list as Annot[]).map(toWidget).filter((w): w is Widget => !!w));
    p.catch(() => m!.delete(pageIndex));
    m.set(pageIndex, p);
  }
  return p;
}

/** Valor atual de um campo: a última op pendente, ou o original. */
function pendingFor(ops: EditOp[], name: string) {
  for (let i = ops.length - 1; i >= 0; i--) { const o = ops[i]; if (o.kind === 'formValue' && o.field === name) return o; }
  return undefined;
}

/** Grava (ou desfaz) o valor de um campo como op formValue. */
function commit(ctx: ViewerCtx, w: Widget, value: string | boolean, original: string | boolean, coalesce?: string) {
  const pend = pendingFor(ctx.ops, w.name);
  const cur = pend ? pend.value : original;
  if (cur === value) return;
  if (pend && value === original) ctx.remove(pend.id);
  else if (pend) ctx.update(pend.id, { value } as Partial<EditOp>, coalesce ? { coalesce } : undefined);
  else {
    const op: EditOp = { id: crypto.randomUUID(), pageIndex: -1, kind: 'formValue', field: w.name, value };
    if (coalesce) ctx.push(op, { coalesce }); else ctx.push(op);
  }
}

/** G20: pausa na digitação que já grava o texto (sem esperar o campo perder o foco). */
const LIVE_MS = 500;
/** G67: alvo de toque mínimo (px), diretriz do Material/Android. */
const TOUCH = 48;

/** G37/D53: corta no limite contando o que o usuário vê (ponto de código; emoji = 1), igual ao handler. */
const clampLen = (v: string, max: number) => (max && [...v].length > max ? [...v].slice(0, max).join('') : v);

/**
 * G20: rascunho de um campo de texto que vira op enquanto se digita (após LIVE_MS de pausa), ao perder o foco e
 * ao desmontar (página virtualizada, troca de modo), sem depender só do blur. Usa sempre o ctx mais recente.
 * Desfazer (D69/D70): as gravações de uma mesma passagem pelo campo usam a mesma chave `coalesce` e viram UM passo;
 * cada vez que se entra no campo, chave nova. Campo sem op pendente: o push da 1ª gravação usa a mesma chave, então
 * criar + digitar também é um passo só.
 */
let editSeq = 0;
function useLiveText(ctx: ViewerCtx, w: Widget, value: string, original: string) {
  const [draft, setDraftState] = useState(value);
  const [focused, setFocused] = useState(false);
  const live = useRef({ ctx, original, draft: value, dirty: false, key: `campo:${w.name}:${++editSeq}` });
  live.current.ctx = ctx; live.current.original = original;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!focused) { setDraftState(value); live.current.draft = value; live.current.dirty = false; }
  }, [value, focused]);
  const flush = useCallback(() => {
    clearTimeout(timer.current); timer.current = undefined;
    const l = live.current;
    if (!l.dirty) return;
    l.dirty = false;
    commit(l.ctx, w, l.draft, l.original, l.key);
  }, [w]);
  useEffect(() => flush, [flush]);   // ao desmontar, grava o que faltava
  const setDraft = (v: string) => {
    const next = clampLen(v, w.maxLen);
    setDraftState(next);
    live.current.draft = next; live.current.dirty = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, LIVE_MS);
  };
  const onFocus = () => { live.current.key = `campo:${w.name}:${++editSeq}`; setFocused(true); };
  return { draft, setDraft, onFocus, onBlur: () => { setFocused(false); flush(); } };
}

/** G67: caixa de toque de pelo menos TOUCH px centrada no campo (só cresce; nunca encolhe o campo). */
function touchBox(b: { left: number; top: number; width: number; height: number }) {
  const w = Math.max(TOUCH, b.width), h = Math.max(TOUCH, b.height);
  return { left: b.left + b.width / 2 - w / 2, top: b.top + b.height / 2 - h / 2, width: w, height: h };
}
/**
 * G67: área de toque invisível em volta de um campo pequeno; tocar nela foca/aciona o campo (label for).
 * Fica ATRÁS dos campos (os campos têm z-[1]), então nunca rouba o toque de um campo vizinho.
 */
function HitArea({ htmlFor, b }: { htmlFor: string; b: { left: number; top: number; width: number; height: number } }) {
  if (b.width >= TOUCH && b.height >= TOUCH) return null;
  return <label htmlFor={htmlFor} aria-hidden className="pointer-events-auto absolute" style={touchBox(b)} />;
}

const fieldCls = 'pdf-paper pointer-events-auto absolute z-[1] rounded-[2px] outline outline-1 outline-accent/60 focus:outline-2 focus:outline-accent disabled:opacity-60';
const ink: CSSProperties = { color: 'var(--annot-ink-black)' };

function TextWidget({ ctx, w, box, scale, value, original }: { ctx: ViewerCtx; w: Widget; box: CSSProperties & { height: number }; scale: number; value: string; original: string }) {
  const { draft, setDraft, onFocus, onBlur } = useLiveText(ctx, w, value, original);
  const size = w.fontSize ? w.fontSize * scale : w.multiline ? 11 * scale : Math.min(box.height * 0.68, 14 * scale);
  const style: CSSProperties = { ...box, ...ink, fontSize: Math.max(6, size), lineHeight: 1.15, textAlign: (['left', 'center', 'right'] as const)[w.align],
    padding: `0 ${2 * scale}px`, ...(w.comb && w.maxLen ? { letterSpacing: `${(Number(box.width) / w.maxLen) - size * 0.6}px`, fontFamily: 'monospace' } : {}) };
  const common = {
    // sem maxLength do HTML: ele conta UTF-16 (emoji = 2); o limite é aplicado no setDraft (clampLen)
    id: `fs-${w.id}`, 'aria-label': w.label, title: w.label, disabled: w.readOnly, value: draft,
    className: clsx(fieldCls, 'resize-none bg-clip-padding'), style, onFocus, onBlur,
  };
  return w.multiline
    ? <textarea {...common} onChange={e => setDraft(e.target.value)} />
    : <input {...common} type={w.password ? 'password' : 'text'} autoComplete="off" enterKeyHint="done"
        onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

/** Lista com texto livre (combo editável): mesmo rascunho ao vivo do campo de texto (G20). */
function EditableCombo({ ctx, w, style, value, original }: { ctx: ViewerCtx; w: Widget; style: CSSProperties; value: string; original: string }) {
  const { draft, setDraft, onFocus, onBlur } = useLiveText(ctx, w, value, original);
  const listId = `fs-list-${w.id}`;
  return (
    <>
      <input id={`fs-${w.id}`} aria-label={w.label} list={listId} value={draft} disabled={w.readOnly} className={fieldCls} style={style} autoComplete="off"
        onChange={e => setDraft(e.target.value)} onFocus={onFocus} onBlur={onBlur} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      <datalist id={listId}>{w.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>
    </>
  );
}

export default function FormLayer({ ctx, pageIndex, viewport }: { ctx: ViewerCtx; pageIndex: number; viewport: PageViewport }) {
  const [widgets, setWidgets] = useState<Widget[] | null>(null);
  const setUi = useFillSign(s => s.set);
  useEffect(() => {
    let alive = true;
    widgetsOf(ctx.pdf, pageIndex).then(w => alive && setWidgets(w), () => alive && setWidgets([]));
    return () => { alive = false; };
  }, [ctx.pdf, pageIndex]);

  /* valor original de cada campo (o primeiro widget do nome vale para os outros) */
  const originals = useMemo(() => {
    const m = new Map<string, string | boolean>();
    for (const w of widgets ?? []) {
      if (w.type === 'radio') { if (w.original === true) m.set(w.name, w.onValue); else if (!m.has(w.name)) m.set(w.name, ''); }
      else if (!m.has(w.name)) m.set(w.name, w.original);
    }
    return m;
  }, [widgets]);

  if (!widgets?.length) return null;
  const scale = viewport.scale;
  return (
    <div className="contents [color-scheme:light]">
      {widgets.map(w => {
        const b = rectToBox(w.rect, viewport);
        const box = { left: b.left, top: b.top, width: b.width, height: b.height };
        const original = originals.get(w.name) ?? w.original;
        const pend = pendingFor(ctx.ops, w.name);
        const value = pend ? pend.value : original;
        switch (w.type) {
          case 'text':
            return (
              <span key={w.id}>
                {!w.readOnly && <HitArea htmlFor={`fs-${w.id}`} b={box} />}
                <TextWidget ctx={ctx} w={w} box={box} scale={scale} value={typeof value === 'string' ? value : ''} original={typeof original === 'string' ? original : ''} />
              </span>
            );
          case 'checkbox':
          case 'radio': {
            const hit = Math.max(TOUCH, b.width, b.height);
            const checked = w.type === 'checkbox' ? value === true : value === w.onValue;
            return (
              <label key={w.id} className="pointer-events-auto absolute flex items-center justify-center"
                style={{ left: b.left + b.width / 2 - hit / 2, top: b.top + b.height / 2 - hit / 2, width: hit, height: hit }}>
                <input type={w.type} name={w.type === 'radio' ? `fs-${pageIndex}-${w.name}` : undefined} aria-label={w.type === 'radio' ? `${w.label}: ${w.onValue}` : w.label}
                  checked={checked} disabled={w.readOnly} className="relative z-[1] m-0 accent-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  style={{ width: Math.max(12, b.width * 0.9), height: Math.max(12, b.height * 0.9) }}
                  onChange={e => commit(ctx, w, w.type === 'checkbox' ? e.target.checked : w.onValue, original)}
                  onClick={e => { if (w.type === 'radio' && checked) { e.preventDefault(); commit(ctx, w, '', original); } }} />
              </label>
            );
          }
          case 'combo':
          case 'list': {
            const v = typeof value === 'string' ? value : '';
            const style: CSSProperties = { ...box, ...ink, fontSize: Math.max(8, Math.min(b.height * 0.6, (w.fontSize || 12) * scale)) };
            if (w.type === 'combo' && w.editable) {
              return (
                <span key={w.id}>
                  {!w.readOnly && <HitArea htmlFor={`fs-${w.id}`} b={box} />}
                  <EditableCombo ctx={ctx} w={w} style={{ ...style, padding: `0 ${2 * scale}px` }} value={v} original={typeof original === 'string' ? original : ''} />
                </span>
              );
            }
            const known = w.options.some(o => o.value === v);
            return (
              <span key={w.id}>
              {!w.readOnly && <HitArea htmlFor={`fs-${w.id}`} b={box} />}
              <select id={`fs-${w.id}`} aria-label={w.label} value={v} disabled={w.readOnly} size={w.type === 'list' ? Math.max(2, Math.min(w.options.length, 6)) : undefined}
                className={fieldCls} style={style} onChange={e => commit(ctx, w, e.target.value, original)}>
                {w.type === 'combo' && <option value="">—</option>}
                {!known && v && <option value={v}>{v}</option>}
                {w.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              </span>
            );
          }
          case 'signature':
            return (
              <span key={w.id}>
              {!w.readOnly && <HitArea htmlFor={`fs-${w.id}`} b={box} />}
              <button id={`fs-${w.id}`} aria-label={`Assinar no campo ${w.label}`} disabled={w.readOnly}
                className="pointer-events-auto absolute z-[1] flex items-center justify-center gap-1 rounded-sm border-2 border-dashed border-accent bg-accent-soft/60 text-xs font-semibold text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                style={box}
                onClick={() => setUi({ palette: null, sign: { kind: 'signature', pageIndex, pdfAt: [(w.rect[0] + w.rect[2]) / 2, (w.rect[1] + w.rect[3]) / 2], rect: w.rect } })}>
                <PenLine className="h-4 w-4" aria-hidden />{b.width > 70 && 'Assinar aqui'}
              </button>
              </span>
            );
        }
        return null;
      })}
    </div>
  );
}
