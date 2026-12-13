/**
 * S12 Criar assinatura ou rubrica: desenhar (traço suave com pressão), digitar ou importar imagem.
 * O resultado é um PNG recortado (sem bordas vazias e com fundo transparente). Nada sai do PC.
 * Digitar: não há fonte cursiva local com licença livre no app, então usa Helvetica oblíqua (sans-serif itálico).
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { backStack } from '../../../app/backStack';
import clsx from 'clsx';
import { PenLine, Keyboard, ImagePlus, Undo2, Eraser } from 'lucide-react';
import { Button, IconButton, TextField } from '../../../ui/primitives';
import { cropToPng, importImage, kindLabel, type SigImage, type SigKind } from './signatures';
import { textoDePlataforma } from '../../../ui/plataforma.ts';

type Tab = 'draw' | 'type' | 'image';
type Ink = 'black' | 'blue';
const inkVar: Record<Ink, string> = { black: '--annot-ink-black', blue: '--annot-ink-blue' };
const cssColor = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || 'currentColor';
const TYPE_FONT = 'italic 120px Helvetica, Arial, "Liberation Sans", sans-serif';

/** Ponto do traço: x, y (px CSS do quadro) e largura. */
type P3 = [number, number, number];

/** Desenha os traços com curvas pelos pontos médios e largura variável. */
function drawPaths(ctx: CanvasRenderingContext2D, paths: P3[][], color: string, k = 1) {
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const p of paths) {
    if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0] * k, p[0][1] * k, (p[0][2] * k) / 2, 0, Math.PI * 2); ctx.fill(); continue; }
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i];
      const m0 = i === 1 ? a : [(p[i - 2][0] + a[0]) / 2, (p[i - 2][1] + a[1]) / 2];
      const m1 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      ctx.lineWidth = ((a[2] + b[2]) / 2) * k;
      ctx.beginPath(); ctx.moveTo(m0[0] * k, m0[1] * k); ctx.quadraticCurveTo(a[0] * k, a[1] * k, m1[0] * k, m1[1] * k); ctx.stroke();
      if (i === p.length - 1) { ctx.beginPath(); ctx.moveTo(m1[0] * k, m1[1] * k); ctx.lineTo(b[0] * k, b[1] * k); ctx.stroke(); }
    }
  }
}

export interface SignaturePadProps {
  kind: SigKind;
  /** Já tem 3 salvas: não oferece salvar. */
  canSave: boolean;
  onCancel(): void;
  onDone(sig: SigImage, save: boolean): void;
}

export default function SignaturePad({ kind, canSave, onCancel, onDone }: SignaturePadProps) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>('draw');
  const [ink, setInk] = useState<Ink>('black');
  const [paths, setPaths] = useState<P3[][]>([]);
  const [typed, setTyped] = useState('');
  const [imported, setImported] = useState<SigImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // G21: começa DESMARCADO (privacidade acima da conveniência): guardar é escolha do usuário a cada vez.
  const [save, setSave] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<P3[] | null>(null);
  const label = kindLabel(kind);

  useEffect(() => { const d = dlg.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  // D90: o voltar do Android fecha (= Cancelar). Toque no fundo não fecha: protege o desenho em andamento.
  const cancelRef = useRef(onCancel); cancelRef.current = onCancel;
  useEffect(() => backStack.push('dispensavel', () => cancelRef.current()), []);

  /* quadro de desenho: tamanho real × dpr, redesenha ao mudar traços, cor ou tamanho */
  const redraw = () => {
    const c = canvas.current; if (!c) return;
    const r = c.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const ctx = c.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, r.width, r.height);
    drawPaths(ctx, live.current ? [...paths, live.current] : paths, cssColor(inkVar[ink]));
  };
  useEffect(() => {
    redraw();
    const c = canvas.current; if (!c) return;
    const ro = new ResizeObserver(() => redraw()); ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths, ink, tab]);

  const pt = (e: { clientX: number; clientY: number; pressure: number; pointerType: string }): P3 => {
    const r = canvas.current!.getBoundingClientRect();
    // mouse informa 0,5 fixo; caneta e alguns dedos informam a pressão real
    const p = e.pointerType === 'mouse' || !e.pressure ? 0.5 : e.pressure;
    return [e.clientX - r.left, e.clientY - r.top, 1.4 + p * 2.6];
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    live.current = [pt(e)]; redraw();
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const cur = live.current; if (!cur) return;
    const evs = (e.nativeEvent.getCoalescedEvents?.() ?? []) as PointerEvent[];
    for (const ev of evs.length ? evs : [e.nativeEvent]) {
      const p = pt(ev); const last = cur[cur.length - 1];
      const dist = Math.hypot(p[0] - last[0], p[1] - last[1]);
      if (dist < 1.5) continue;
      p[2] = last[2] * 0.6 + p[2] * 0.4;          // suaviza a variação de largura
      cur.push(p);
    }
    redraw();
  };
  const up = () => { if (live.current) { const p = live.current; live.current = null; setPaths(ps => [...ps, p]); } };

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null); setBusy(true);
    try {
      const img = await importImage(f);
      if (!img) throw new Error('Não achamos traços nesta imagem. Use uma foto da assinatura em papel claro.');
      setImported(img);
    } catch (e) { setError((e as Error).message); setImported(null); } finally { setBusy(false); }
  };

  /** Gera o PNG final do que estiver na aba atual. */
  const build = (): SigImage | null => {
    if (tab === 'image') return imported;
    const off = document.createElement('canvas');
    const ctx = off.getContext('2d')!;
    if (tab === 'draw') {
      const r = canvas.current!.getBoundingClientRect();
      const k = 3;                                    // resolução 3× para ficar nítida no PDF
      off.width = Math.ceil(r.width * k); off.height = Math.ceil(r.height * k);
      drawPaths(ctx, paths, cssColor(inkVar[ink]), k);
      const flat = paths.map(p => p.map(q => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10, Math.round(q[2] * 100) / 100]));
      return cropToPng(off, flat, 12);
    }
    const text = typed.trim(); if (!text) return null;
    ctx.font = TYPE_FONT;
    off.width = Math.ceil(ctx.measureText(text).width + 80); off.height = 200;
    ctx.font = TYPE_FONT; ctx.fillStyle = cssColor(inkVar[ink]); ctx.textBaseline = 'middle';
    ctx.fillText(text, 40, 100);
    return cropToPng(off, [], 12);
  };

  const empty = tab === 'draw' ? paths.length === 0 : tab === 'type' ? !typed.trim() : !imported;
  const done = () => {
    const sig = build();
    if (!sig) { setError(tab === 'draw' ? 'Desenhe a sua ' + label + ' primeiro.' : 'Nada para usar ainda.'); return; }
    onDone(sig, canSave && save);
  };

  const tabs: { id: Tab; label: string; icon: JSX.Element }[] = [
    { id: 'draw', label: 'Desenhar', icon: <PenLine className="h-4 w-4" aria-hidden /> },
    { id: 'type', label: 'Digitar', icon: <Keyboard className="h-4 w-4" aria-hidden /> },
    { id: 'image', label: 'Imagem', icon: <ImagePlus className="h-4 w-4" aria-hidden /> },
  ];

  return (
    <dialog ref={dlg} onCancel={e => { e.preventDefault(); onCancel(); }} aria-labelledby="sigpad-title"
      className="w-[calc(100%-16px)] max-w-xl rounded-xl bg-bg p-4 text-text shadow-pop backdrop:bg-text/40 sm:p-6">
      <h2 id="sigpad-title" className="text-xl">{kind === 'signature' ? 'Criar assinatura' : 'Criar rubrica'}</h2>

      <div role="tablist" aria-label="Como criar" className="mt-3 flex gap-1 rounded-lg bg-surface p-1">
        {tabs.map(t => (
          <button key={t.id} role="tab" id={`sig-tab-${t.id}`} aria-selected={tab === t.id} aria-controls="sig-panel"
            onClick={() => { setTab(t.id); setError(null); }}
            className={clsx('flex h-12 flex-1 items-center justify-center gap-2 rounded-md text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              tab === t.id ? 'bg-bg text-accent shadow-card' : 'text-text-muted')}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      <div id="sig-panel" role="tabpanel" aria-labelledby={`sig-tab-${tab}`} className="mt-3">
        {tab === 'draw' && (
          <div className="relative">
            <canvas ref={canvas} aria-label={`Quadro para desenhar a ${label} ${textoDePlataforma('com o dedo ou a caneta', 'com o mouse ou uma caneta digital')}`}
              className="pdf-paper block h-52 w-full touch-none rounded-lg border border-border"
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
            <div className="pointer-events-none absolute inset-x-6 bottom-12 border-b border-dashed border-border-input" aria-hidden />
            {paths.length === 0 && <span className="pdf-paper-muted pointer-events-none absolute inset-x-0 bottom-14 text-center text-sm">{kind === 'signature' ? 'Assine aqui' : 'Faça a rubrica aqui'}</span>}
            <div className="absolute right-1 top-1 flex">
              <IconButton label="Desfazer traço" disabled={!paths.length} onClick={() => setPaths(p => p.slice(0, -1))}><Undo2 className="h-5 w-5" /></IconButton>
              <IconButton label="Limpar" disabled={!paths.length} onClick={() => setPaths([])}><Eraser className="h-5 w-5" /></IconButton>
            </div>
          </div>
        )}
        {tab === 'type' && (
          <div>
            <TextField label={kind === 'signature' ? 'Seu nome' : 'Suas iniciais'} value={typed} maxLength={60} autoFocus
              onChange={e => setTyped(e.target.value)} autoComplete="name" />
            <div className="pdf-paper mt-3 flex h-28 items-center justify-center overflow-hidden rounded-lg border border-border px-4">
              <span className="truncate text-[40px] italic leading-none" style={{ fontFamily: 'Helvetica, Arial, "Liberation Sans", sans-serif', color: `var(${inkVar[ink]})` }}>
                {typed.trim() || <span className="pdf-paper-muted text-base not-italic">A prévia aparece aqui</span>}
              </span>
            </div>
          </div>
        )}
        {tab === 'image' && (
          <div>
            <label className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-md bg-surface-2 px-4 text-sm font-semibold focus-within:outline focus-within:outline-2 focus-within:outline-accent">
              <ImagePlus className="h-4 w-4" aria-hidden />Escolher imagem
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e => pickFile(e.target.files?.[0])} />
            </label>
            <p className="mt-2 text-xs text-text-muted">Uma foto da assinatura em papel branco funciona bem: o fundo claro some e as bordas são cortadas.</p>
            <div className="pdf-paper mt-3 flex h-28 items-center justify-center rounded-lg border border-border p-2" aria-live="polite">
              {busy ? <span className="pdf-paper-muted text-sm">Preparando…</span>
                : imported ? <img src={imported.dataUrl} alt={`Prévia da ${label} importada`} className="max-h-full max-w-full object-contain" />
                : <span className="pdf-paper-muted text-sm">Nenhuma imagem escolhida</span>}
            </div>
          </div>
        )}
      </div>

      {tab !== 'image' && (
        <fieldset className="mt-3 flex items-center gap-2">
          <legend className="sr-only">Cor da tinta</legend>
          <span className="text-sm text-text-muted" aria-hidden>Tinta</span>
          {(['black', 'blue'] as Ink[]).map(c => (
            <button key={c} aria-label={c === 'black' ? 'Preta' : 'Azul'} aria-pressed={ink === c} onClick={() => setInk(c)}
              className={clsx('flex h-12 w-12 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', ink === c && 'bg-accent-soft')}>
              <span className="h-6 w-6 rounded-full" style={{ background: `var(${inkVar[c]})` }} />
            </button>
          ))}
        </fieldset>
      )}

      {canSave
        ? <label className="mt-2 flex min-h-12 items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-accent" checked={save} onChange={e => setSave(e.target.checked)} />
            Salvar esta {label} neste PC para usar de novo
          </label>
        : <p className="mt-2 text-sm text-text-muted">Você já tem 3 {kind === 'signature' ? 'assinaturas' : 'rubricas'} salvas: esta será usada só agora.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancelar</Button>
        <Button onClick={done} disabled={empty || busy}>Usar</Button>
      </div>
    </dialog>
  );
}
