/**
 * S13 Organizar páginas: /ferramentas/organizar/:id?
 * Grade de miniaturas (pdf.js, sob demanda), seleção múltipla, girar, apagar, mover (arrastar pela alça com o dedo
 * ou mouse, botões "para trás/para frente" e teclado: Espaço pega/solta, setas movem, Esc cancela), inserir página
 * em branco, extrair e salvar como cópia (padrão) ou substituir o original (com confirmação).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { backStack } from '../../app/backStack';
import clsx from 'clsx';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckSquare, FilePlus, FileOutput, GripVertical, RotateCcw, RotateCw, Save, Square, Trash2, Undo2 } from 'lucide-react';
import { db, DocumentRow } from '../../core/db';
import { saveBytes } from '../../core/files';
import { reorganize, type PageSpec } from '../../core/edit';
import { thumbFor, cachedThumb } from '../../core/pdf/thumbs';
import type { PDFDocumentProxy } from '../../core/pdf/engine';
import { Button, Dialog, IconButton, Sheet, SheetItem, Toast } from '../../ui/primitives';
import { textoDePlataforma } from '../../ui/plataforma.ts';
import DocPicker from '../ui/DocPicker';
import { ToolFrame, Notice, PasswordDialog, Working, useSource, resultName, saveResult, errorText } from '../ui/common';

type Rot = 0 | 90 | 180 | 270;
type Item = { key: string; kind: 'page'; src: number; rotate: Rot } | { key: string; kind: 'blank'; size: [number, number] };
const THUMB_W = 200;
let keySeq = 0;
const newKey = () => `k${++keySeq}`;
const rot = (r: number) => ((((r % 360) + 360) % 360) as Rot);

export default function OrganizePage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { src, submitPassword } = useSource(id);

  if (!id) {
    return (
      <ToolFrame title="Organizar páginas">
        <DocPicker intro="Escolha o PDF que você quer organizar." onPick={([d]) => d && nav(`/ferramentas/organizar/${d.id}`, { replace: true })} />
      </ToolFrame>
    );
  }
  if (src.status === 'ready') return <Organizer key={src.doc.id} doc={src.doc} bytes={src.bytes} pdf={src.pdf} password={src.password} />;
  return (
    <ToolFrame title="Organizar páginas">
      <div className="space-y-4 p-4">
        {(src.status === 'loading' || src.status === 'idle') && <Working label="Abrindo o PDF…" />}
        {src.status === 'error' && <>
          <Notice tone="error">{src.error}</Notice>
          <Button variant="secondary" onClick={() => nav('/ferramentas/organizar', { replace: true })}>Escolher outro PDF</Button>
        </>}
      </div>
      {src.status === 'password' && <PasswordDialog open name={src.doc.name} wrong={src.wrong} onSubmit={submitPassword} onCancel={() => nav(-1)} />}
    </ToolFrame>
  );
}

/* ------------------------------------------------------------------ editor */

function Organizer({ doc, bytes, pdf, password }: { doc: DocumentRow; bytes: Uint8Array; pdf: PDFDocumentProxy; password?: string }) {
  const nav = useNavigate();
  const initial = useMemo<Item[]>(() => Array.from({ length: pdf.numPages }, (_, i) => ({ key: newKey(), kind: 'page', src: i, rotate: 0 })), [pdf]);
  const [items, setItemsRaw] = useState<Item[]>(initial);
  const [history, setHistory] = useState<Item[][]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saveSheet, setSaveSheet] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [grabbed, setGrabbed] = useState<string | null>(null);
  const [live, setLive] = useState('');
  const focusKey = useRef<string | null>(null);
  const gridRef = useRef<HTMLUListElement>(null);

  const dirty = history.length > 0;
  // histórico para Desfazer (o estado anterior é lido de um ref: os updaters do React podem rodar duas vezes)
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const setItems = useCallback((next: Item[] | ((p: Item[]) => Item[])) => {
    const prev = itemsRef.current;
    const n = typeof next === 'function' ? next(prev) : next;
    if (n === prev) return;
    itemsRef.current = n;
    setHistory(h => [...h.slice(-49), prev]);
    setItemsRaw(n);
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);
  // mantém o foco do teclado na página que acabou de mudar de lugar
  useLayoutEffect(() => {
    if (!focusKey.current) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-key="${focusKey.current}"] button[data-select]`)?.focus();
    focusKey.current = null;
  });

  const label = (it: Item) => (it.kind === 'blank' ? 'página em branco' : `página ${it.src + 1}`);
  const selectedKeys = items.filter(i => sel.has(i.key)).map(i => i.key);
  const nSel = selectedKeys.length;

  /* ----- ações ----- */
  const undo = () => {
    if (!history.length) return;
    const prev = history[history.length - 1];
    itemsRef.current = prev;
    setItemsRaw(prev);
    setHistory(h => h.slice(0, -1));
    setSel(new Set());
  };
  const toggle = (key: string) => setSel(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const selectAll = () => setSel(nSel === items.length ? new Set() : new Set(items.map(i => i.key)));
  const rotateSel = (delta: number) => {
    setItems(p => p.map(it => (sel.has(it.key) && it.kind === 'page' ? { ...it, rotate: rot(it.rotate + delta) } : it)));
    setLive(`${nSel} ${nSel === 1 ? 'página girada' : 'páginas giradas'}.`);
  };
  const deleteSel = () => {
    if (nSel >= items.length) { setToast('O PDF precisa ficar com pelo menos uma página.'); return; }
    setItems(p => p.filter(it => !sel.has(it.key)));
    setLive(`${nSel} ${nSel === 1 ? 'página apagada' : 'páginas apagadas'}. Use Desfazer se precisar.`);
    setToast(`${nSel} ${nSel === 1 ? 'página apagada' : 'páginas apagadas'}`);
    setSel(new Set());
  };
  /** Move as chaves para a posição `to` (índice na lista atual, antes da remoção). */
  const moveKeys = useCallback((keys: string[], to: number) => {
    setItems(p => {
      const set = new Set(keys);
      const moving = p.filter(i => set.has(i.key));
      if (!moving.length) return p;
      const before = p.slice(0, to).filter(i => set.has(i.key)).length;
      const rest = p.filter(i => !set.has(i.key));
      const at = Math.max(0, Math.min(rest.length, to - before));
      const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
      return next.every((it, i) => it === p[i]) ? p : next;
    });
  }, [setItems]);
  const shiftSel = (dir: -1 | 1) => {
    const idx = items.map((it, i) => (sel.has(it.key) ? i : -1)).filter(i => i >= 0);
    if (!idx.length) return;
    const to = dir < 0 ? Math.max(0, idx[0] - 1) : Math.min(items.length, idx[idx.length - 1] + 2);
    moveKeys(selectedKeys, to);
    setLive(dir < 0 ? 'Movida para trás.' : 'Movida para frente.');
  };
  const insertBlank = async () => {
    const lastSel = items.reduce((acc, it, i) => (sel.has(it.key) ? i : acc), -1);
    const at = lastSel >= 0 ? lastSel + 1 : items.length;
    const ref = items[Math.max(0, at - 1)];
    let size: [number, number] = [595.28, 841.89];
    if (ref?.kind === 'page') {
      try {
        const page = await pdf.getPage(ref.src + 1);
        const [x0, y0, x1, y1] = page.view; const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
        size = (Number(page.rotate) + ref.rotate) % 180 ? [h, w] : [w, h];
      } catch { /* usa A4 */ }
    } else if (ref?.kind === 'blank') size = ref.size;
    const blank: Item = { key: newKey(), kind: 'blank', size };
    setItems(p => [...p.slice(0, at), blank, ...p.slice(at)]);
    setLive(`Página em branco inserida na posição ${at + 1}.`);
  };
  const specsOf = (list: Item[]): PageSpec[] => list.map(it => (it.kind === 'blank' ? { blank: it.size } : it.rotate ? { src: it.src, rotate: it.rotate } : { src: it.src }));

  const run = async (what: string, fn: () => Promise<void>) => {
    setError(null); setBusy(what);
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const extract = () => run('Extraindo páginas…', async () => {
    const list = items.filter(i => sel.has(i.key));
    const pages = list.filter(i => i.kind === 'page').map(i => (i as { src: number }).src + 1);
    const suffix = pages.length && pages.length <= 3 ? `página${pages.length > 1 ? 's' : ''} ${pages.join(', ')}` : 'páginas extraídas';
    const out = await reorganize(bytes, specsOf(list), { password });
    const row = await saveResult(resultName(doc.name, suffix), out, list.length);
    nav(`/ver/${row.id}`);
  });
  const saveCopy = () => run('Salvando a cópia…', async () => {
    setSaveSheet(false);
    const out = await reorganize(bytes, specsOf(items), { password });
    const row = await saveResult(resultName(doc.name, 'organizado'), out, items.length);
    nav(`/ver/${row.id}`, { replace: true });
  });
  const replace = () => run('Substituindo o arquivo…', async () => {
    setConfirmReplace(false);
    const out = await reorganize(bytes, specsOf(items), { password });
    await saveBytes(doc, out);
    await db.documents.update(doc.id, { pages: items.length, lastPage: 0 });
    nav(`/ver/${doc.id}`, { replace: true });
  });

  /* ----- arrastar (alça) ----- */
  const [drag, setDrag] = useState<{ key: string; x: number; y: number; target: number | null } | null>(null);
  const scrollTimer = useRef<number>();
  const targetAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-idx]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const i = Number(el.dataset.idx);
    return x > r.left + r.width / 2 ? i + 1 : i;
  };
  const onHandleDown = (e: React.PointerEvent, key: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDrag({ key, x: e.clientX, y: e.clientY, target: null });
  };
  const onHandleMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const { clientX: x, clientY: y } = e;
    setDrag(d => (d ? { ...d, x, y, target: targetAt(x, y) } : d));
    clearInterval(scrollTimer.current);
    const edge = 72;
    const v = y < edge + 56 ? -14 : y > window.innerHeight - edge - 64 ? 14 : 0; // 56/64: barras fixas
    if (v) scrollTimer.current = window.setInterval(() => window.scrollBy(0, v), 16);
  };
  const endDrag = (commit: boolean) => {
    clearInterval(scrollTimer.current);
    if (drag && commit && drag.target !== null) {
      const keys = sel.has(drag.key) ? selectedKeys : [drag.key];
      moveKeys(keys, drag.target);
      setLive(`${keys.length > 1 ? `${keys.length} páginas movidas` : 'Página movida'} para a posição ${Math.min(drag.target + 1, items.length)}.`);
    }
    setDrag(null);
  };
  useEffect(() => () => clearInterval(scrollTimer.current), []);

  /* ----- teclado ----- */
  const columns = () => {
    const tiles = gridRef.current?.querySelectorAll<HTMLElement>('[data-idx]');
    if (!tiles?.length) return 1;
    const top = tiles[0].offsetTop; let n = 0;
    for (const t of tiles) { if (t.offsetTop !== top) break; n++; }
    return Math.max(1, n);
  };
  const onTileKey = (e: React.KeyboardEvent, it: Item, index: number) => {
    if (e.key === ' ') {
      e.preventDefault();
      if (grabbed === it.key) { setGrabbed(null); setLive(`${label(it)} solta na posição ${index + 1}.`); }
      else { setGrabbed(it.key); setLive(`${label(it)} pega. Use as setas para mover, Espaço para soltar e Esc para cancelar.`); }
      return;
    }
    if (e.key === 'Escape' && grabbed) { e.preventDefault(); setGrabbed(null); setLive('Movimento encerrado.'); return; }
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -columns() : e.key === 'ArrowDown' ? columns() : 0;
    if (!step) return;
    e.preventDefault();
    const dest = Math.max(0, Math.min(items.length - 1, index + step));
    if (grabbed === it.key) {
      if (dest === index) return;
      focusKey.current = it.key;
      moveKeys([it.key], dest > index ? dest + 1 : dest);
      setLive(`Posição ${dest + 1} de ${items.length}.`);
    } else {
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-idx="${dest}"] button[data-select]`)?.focus();
    }
  };

  const leave = () => (dirty ? setConfirmLeave(true) : nav(-1));
  // D90: com alterações, o voltar do Android não sai calado: pergunta "Sair sem salvar?" (crítico)
  useEffect(() => (dirty ? backStack.push('critico', () => undefined, () => setConfirmLeave(true)) : undefined), [dirty]);

  return (
    <ToolFrame title={<><span className="sm:hidden">Organizar</span><span className="hidden sm:inline">Organizar páginas</span></>} onBack={leave}
      actions={<>
        <IconButton label="Desfazer" disabled={!history.length || !!busy} onClick={undo}><Undo2 className="h-5 w-5" /></IconButton>
        <IconButton label={nSel === items.length ? 'Limpar seleção' : 'Selecionar todas'} onClick={selectAll}>
          {nSel === items.length ? <Square className="h-5 w-5" /> : <CheckSquare className="h-5 w-5" />}
        </IconButton>
        <Button size="sm" className="mr-2" icon={<Save className="h-4 w-4" />} disabled={!dirty || !!busy} onClick={() => setSaveSheet(true)}>Salvar</Button>
      </>}>
      <div className="px-4 pt-3 text-sm text-text-muted">
        <p className="truncate" title={doc.name}>{doc.name}</p>
        <p>{items.length} {items.length === 1 ? 'página' : 'páginas'}{nSel ? ` · ${nSel} selecionada${nSel > 1 ? 's' : ''}` : ` · ${textoDePlataforma('toque para selecionar; arraste pela alça para mover', 'clique para selecionar; arraste pela alça para mover')}`}</p>
      </div>
      {error && <div className="px-4 pt-3"><Notice tone="error">{error}</Notice></div>}
      {busy && <div className="px-4 pt-3"><Working label={busy} /></div>}

      <ul ref={gridRef} aria-label="Páginas do PDF" aria-describedby="org-ajuda"
        className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3 px-4 pb-40 pt-3 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
        {items.map((it, i) => (
          <Tile key={it.key} item={it} index={i} total={items.length} pdf={pdf}
            selected={sel.has(it.key)} grabbed={grabbed === it.key} dragging={drag?.key === it.key || (!!drag && sel.has(drag.key) && sel.has(it.key))}
            dropBefore={drag?.target === i} dropAfter={drag?.target === items.length && i === items.length - 1}
            onToggle={() => toggle(it.key)} onKey={e => onTileKey(e, it, i)}
            onHandleDown={e => onHandleDown(e, it.key)} onHandleMove={onHandleMove} onHandleUp={() => endDrag(true)} onHandleCancel={() => endDrag(false)} />
        ))}
      </ul>
      <p id="org-ajuda" className="sr-only">Enter seleciona. Espaço pega a página; as setas a movem; Espaço solta; Esc cancela.</p>
      <div aria-live="polite" className="sr-only">{live}</div>

      {drag && (
        <div aria-hidden className="pointer-events-none fixed z-30 h-20 w-16 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-accent bg-bg shadow-pop"
          style={{ left: drag.x, top: drag.y }}>
          <span className="flex h-full items-center justify-center text-xs font-semibold text-accent">
            {sel.has(drag.key) && nSel > 1 ? `${nSel} págs.` : 'Mover'}
          </span>
        </div>
      )}

      {/* barra de ações */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg pb-[env(safe-area-inset-bottom)] md:left-20">
        <div className="mx-auto grid max-w-[960px] grid-cols-7 px-1">
          <ActionBtn label="Girar para a esquerda" short="Esquerda" icon={<RotateCcw />} disabled={!nSel || !!busy} onClick={() => rotateSel(-90)} />
          <ActionBtn label="Girar para a direita" short="Direita" icon={<RotateCw />} disabled={!nSel || !!busy} onClick={() => rotateSel(90)} />
          <ActionBtn label="Mover para trás" short="Trás" icon={<ArrowLeft />} disabled={!nSel || !!busy} onClick={() => shiftSel(-1)} />
          <ActionBtn label="Mover para frente" short="Frente" icon={<ArrowRight />} disabled={!nSel || !!busy} onClick={() => shiftSel(1)} />
          <ActionBtn label="Inserir página em branco" short="Branco" icon={<FilePlus />} disabled={!!busy} onClick={insertBlank} />
          <ActionBtn label="Extrair as selecionadas para um PDF novo" short="Extrair" icon={<FileOutput />} disabled={!nSel || !!busy} onClick={extract} />
          <ActionBtn label="Apagar as selecionadas" short="Apagar" icon={<Trash2 />} danger disabled={!nSel || !!busy} onClick={deleteSel} />
        </div>
      </div>

      {toast && <div className="fixed inset-x-4 bottom-24 z-30 mx-auto max-w-md"><Toast text={toast} action={history.length ? 'Desfazer' : undefined} onAction={() => { undo(); setToast(null); }} /></div>}

      <Sheet open={saveSheet} onClose={() => setSaveSheet(false)} title="Salvar">
        <SheetItem icon={<FilePlus />} onClick={saveCopy}>Salvar como cópia (recomendado)</SheetItem>
        <SheetItem icon={<Save />} danger onClick={() => { setSaveSheet(false); setConfirmReplace(true); }}>Substituir o original</SheetItem>
      </Sheet>
      <Dialog open={confirmReplace} onClose={() => setConfirmReplace(false)} title="Substituir o original?"
        actions={<>
          <Button variant="ghost" onClick={() => setConfirmReplace(false)}>Cancelar</Button>
          <Button variant="danger" onClick={replace}>Substituir</Button>
        </>}>
        O arquivo "{doc.name}" será gravado com a nova ordem de páginas. Isso não pode ser desfeito pelo app.
        {password && ' A proteção por senha continua, com a mesma senha.'}
      </Dialog>
      <Dialog open={confirmLeave} onClose={() => setConfirmLeave(false)} title="Sair sem salvar?"
        actions={<>
          <Button variant="ghost" onClick={() => setConfirmLeave(false)}>Continuar aqui</Button>
          <Button variant="danger" onClick={() => nav(-1)}>Descartar</Button>
        </>}>
        As mudanças nas páginas serão perdidas.
      </Dialog>
    </ToolFrame>
  );
}

function ActionBtn({ label, short, icon, onClick, disabled, danger }: { label: string; short: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className={clsx('flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-0.5 px-0 text-xs active:bg-surface disabled:opacity-45 [&>svg]:h-5 [&>svg]:w-5',
        danger ? 'text-danger' : 'text-text')}>
      {icon}<span aria-hidden className="truncate">{short}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ miniatura */

function Tile({ item, index, total, pdf, selected, grabbed, dragging, dropBefore, dropAfter, onToggle, onKey, onHandleDown, onHandleMove, onHandleUp, onHandleCancel }: {
  item: Item; index: number; total: number; pdf: PDFDocumentProxy; selected: boolean; grabbed: boolean; dragging: boolean; dropBefore: boolean; dropAfter: boolean;
  onToggle(): void; onKey(e: React.KeyboardEvent): void;
  onHandleDown(e: React.PointerEvent): void; onHandleMove(e: React.PointerEvent): void; onHandleUp(): void; onHandleCancel(): void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const src = item.kind === 'page' ? item.src : -1;
  const [thumb, setThumb] = useState<string | undefined>(() => (src >= 0 ? cachedThumb(pdf, src, THUMB_W) : undefined));
  const [failed, setFailed] = useState(false);

  // miniatura só quando a página chega perto da tela (e cancela se sair antes de ficar pronta)
  useEffect(() => {
    if (src < 0 || thumb) return;
    const el = ref.current; if (!el) return;
    let ctrl: AbortController | null = null;
    const io = new IntersectionObserver(([en]) => {
      if (en.isIntersecting && !ctrl) {
        ctrl = new AbortController();
        thumbFor(pdf, src, THUMB_W, ctrl.signal).then(setThumb).catch(e => { if ((e as DOMException)?.name !== 'AbortError') setFailed(true); });
      } else if (!en.isIntersecting && ctrl) { ctrl.abort(); ctrl = null; }
    }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => { io.disconnect(); ctrl?.abort(); };
  }, [pdf, src, thumb]);

  const rotate = item.kind === 'page' ? item.rotate : 0;
  const name = item.kind === 'blank' ? 'Página em branco' : `Página ${item.src + 1} do original`;
  return (
    <li ref={ref} data-idx={index} data-key={item.key} className="relative [contain-intrinsic-size:auto_200px] [content-visibility:auto]">
      {dropBefore && <span aria-hidden className="absolute -left-2 top-0 h-full w-1 rounded-full bg-accent" />}
      {dropAfter && <span aria-hidden className="absolute -right-2 top-0 h-full w-1 rounded-full bg-accent" />}
      <div className={clsx('rounded-md border-2 p-1 transition-shadow duration-fast',
        selected ? 'border-accent bg-accent-soft' : 'border-transparent',
        grabbed && 'shadow-pop ring-2 ring-accent', dragging && 'opacity-40')}>
        <button type="button" data-select aria-pressed={selected} onClick={onToggle} onKeyDown={onKey}
          onKeyUp={e => { if (e.key === ' ') e.preventDefault(); }}
          aria-label={`${name}, posição ${index + 1} de ${total}${rotate ? `, girada ${rotate} graus` : ''}${grabbed ? ', pega para mover' : ''}`}
          className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-sm bg-surface">
          {item.kind === 'blank' ? (
            <span className="pdf-paper flex items-center justify-center border border-border text-xs text-text-muted"
              style={{ aspectRatio: `${item.size[0]} / ${item.size[1]}`, maxWidth: '100%', maxHeight: '100%', width: item.size[0] >= item.size[1] ? '100%' : 'auto', height: item.size[0] >= item.size[1] ? 'auto' : '100%' }}>
              Em branco
            </span>
          ) : thumb ? (
            <img src={thumb} alt="" draggable={false}
              className={clsx('pdf-paper rounded-paper object-contain shadow-paper transition-transform duration-base', rotate % 180 ? 'max-h-[75%] max-w-full' : 'max-h-full max-w-full')}
              style={{ transform: rotate ? `rotate(${rotate}deg)` : undefined }} />
          ) : (
            <span className={clsx('h-[85%] w-[70%] rounded-sm', failed ? 'bg-surface-2' : 'bg-surface-2 motion-safe:animate-pulse')} aria-hidden />
          )}
          {selected && <span aria-hidden className="absolute left-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-on-accent"><CheckSquare className="h-4 w-4" /></span>}
          {rotate !== 0 && <span aria-hidden className="absolute bottom-1 left-1 rounded-full bg-text/75 px-1.5 text-xs text-bg">{rotate}°</span>}
        </button>
        <div className="mt-1 flex items-center justify-between">
          <span className="pl-1 text-xs text-text-muted" aria-hidden>{index + 1}{item.kind === 'page' && item.src !== index ? ` (era ${item.src + 1})` : ''}</span>
          <button type="button" aria-label={`Arrastar ${name.toLowerCase()} para outra posição`} title="Arrastar"
            className="flex h-12 w-10 cursor-grab touch-none items-center justify-center rounded-sm text-text-muted active:cursor-grabbing active:bg-surface-2"
            onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleCancel}
            onLostPointerCapture={onHandleCancel}>
            <GripVertical className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
    </li>
  );
}
