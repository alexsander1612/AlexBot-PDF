/**
 * Host do visualizador: barras, modo ativo, senha, rascunho, "sair sem salvar", visualização (S06) e links.
 * Cada modo (viewer/modes/*) entra por ViewerCtx; toda gravação passa por ctx.save().
 * Configurações (author, night, defaultView) vêm de core/settings (D2); o modo de rolagem de cada
 * documento fica em documents.viewMode (sem valor = defaultView).
 * Voltar do Android (D22, @capacitor/app): registrado só enquanto o visualizador está aberto; a ordem está em
 * saveLogic.backStep (fecha diálogo → painel → volta ao Ler → pergunta se há alterações → sai).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Save, AlertTriangle, Lock, PanelRight, ChevronLeft, ChevronRight } from 'lucide-react';
import clsx from 'clsx';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { db } from '../core/db';
import { useSetting } from '../core/settings';
import type { EditOp } from '../core/edit/ops';
import { resolveDest } from '../core/pdf/outline';
import { namedTarget, type PageLink } from '../core/pdf/links';
import { Button, Dialog, EmptyState, IconButton, TextField } from '../ui/primitives';
import * as toastApi from '../app/toast';
import { useTts } from './tts/store';
import { backStack } from '../app/backStack';
import { pagePillBottom, viewerToastBottom } from './layout';
import type { ModeId, ViewerCtx } from './types';
import { modes } from './modes/registry';
import { useDocument } from './useDocument';
import { backStep, escStep, bigWarningText, createBackGuard, NOT_ALLOWED_TEXT, NOT_ALLOWED_TITLE } from './saveLogic';
import { pagePixelBudget, useViewport, type ViewMode } from './useViewport';
import PageView from './PageView';
import ViewMenu from './modes/read/ViewMenu';
import LinkDialog, { askOpenUrl } from './modes/read/LinkDialog';

const plural = (n: number) => (n === 1 ? '1 alteração' : `${n} alterações`);
const none: EditOp[] = [];

export default function ViewerHost() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  /* toast global (G84/D67): o aviso sobrevive a sair da tela (ex.: "Salvar e sair") */
  const showToast = useCallback((text: string, tone?: 'info' | 'error') => { toastApi.showToast({ text, tone: tone ?? 'info' }); }, []);
  const d = useDocument(id, showToast);
  const [modeId, setModeId] = useState<ModeId>('read');
  const mode = modes[modeId];
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState(false);
  const [pwInput, setPwInput] = useState('');
  const [leaveAsk, setLeaveAsk] = useState(false);

  /* configurações (D2) e modo de rolagem do documento */
  const [author] = useSetting('author');
  const [night, setNight, nightLoaded] = useSetting('night');
  const [defaultView, , viewLoaded] = useSetting('defaultView');
  const docView = useLiveQuery(async () => ({ v: (await db.documents.get(id))?.viewMode }), [id]);
  const viewMode: ViewMode = (docView?.v === 'single' || docView?.v === 'continuous' ? docView.v : defaultView);
  const viewReady = nightLoaded && viewLoaded && docView !== undefined;
  const setViewMode = (m: ViewMode) => { db.documents.update(id, { viewMode: m }).catch(() => undefined); };

  /* toque simples alterna as barras, mas espera para não brigar com o toque duplo (zoom) */
  const tapTimer = useRef<number>();
  const onDoubleTap = useCallback(() => clearTimeout(tapTimer.current), []);
  const v = useViewport(id, d.pdf, { ratios: d.ratios, viewMode, gestures: mode.tapTogglesChrome, onDoubleTap });

  /* G83: o toast sobe acima do indicador de página e da TtsBar (altura medida); ao sair, volta ao padrão da rota (D69). */
  const ttsOpen = useTts(s => s.open);
  const ttsH = useTts(s => s.barH);
  /* N2: altura real da barra inferior do modo (Comentar muda com a Borracha e em telas largas) */
  const barRef = useRef<HTMLDivElement>(null);
  const [barH, setBarH] = useState(0);
  const hasBar = !!(d.doc && d.pdf && d.bytes && mode.BottomBar);
  useEffect(() => {
    const el = barRef.current;
    if (!hasBar || !el) { setBarH(0); return; }
    const measure = () => setBarH(el.getBoundingClientRect().height);
    const ro = new ResizeObserver(measure);
    ro.observe(el); measure();
    return () => ro.disconnect();
  }, [hasBar, modeId]);
  const toastBottom = viewerToastBottom({ mode: modeId, ttsOpen, ttsHeight: ttsH, barH });
  useEffect(() => {
    toastApi.setToastBottom(toastBottom);
    return () => toastApi.setToastBottom(null);
  }, [toastBottom]);
  useEffect(() => () => clearTimeout(tapTimer.current), []);

  /* D61: a recusa do G09 tem diálogo próprio; o "Salvar as alterações?" sai da frente (as alterações continuam) */
  useEffect(() => { if (d.notAllowed) setLeaveAsk(false); }, [d.notAllowed]);

  /* G61: a senha digitada sai do estado assim que o documento abre */
  useEffect(() => { if (d.pdf && !d.needPassword) setPwInput(''); }, [d.pdf, d.needPassword]);

  /* volta para a última página lida, depois de abrir */
  useEffect(() => {
    const last = d.doc?.lastPage;
    if (d.pdf && viewReady && last) requestAnimationFrame(() => setTimeout(() => v.goTo(last), 50));
    // só na primeira abertura deste documento
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.pdf && d.doc?.id, viewReady]);

  /* teclado (desktop): setas e Page Up/Down trocam de página na página única */
  useEffect(() => {
    if (viewMode !== 'single') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, [contenteditable], dialog')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') v.goTo(v.current + 1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') v.goTo(v.current - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewMode, v]);

  const setMode = (m: ModeId) => { setModeId(m); setPanel(false); setChrome(true); };

  const ctx: ViewerCtx | null = d.doc && d.pdf && d.bytes ? {
    doc: d.doc, pdf: d.pdf, bytes: d.bytes, password: d.password,
    page: v.page, visiblePages: v.visiblePages, current: v.current, goTo: v.goTo, zoom: v.zoom,
    ops: d.ops, push: d.push, update: d.update, remove: d.remove,
    undo: d.undo, redo: d.redo, canUndo: d.canUndo, canRedo: d.canRedo,
    save: async o => { await d.save(o); },
    setMode, toast: showToast, settings: { author, night },
  } : null;

  /* links: só no modo Ler. Destino interno navega; URL externa passa pelo diálogo; o resto é ignorado. */
  const nav2 = useRef({ pdf: d.pdf, goTo: v.goTo, current: v.current });
  nav2.current = { pdf: d.pdf, goTo: v.goTo, current: v.current };
  const onLink = useCallback(async (l: PageLink) => {
    const { pdf, goTo, current } = nav2.current; if (!pdf) return;
    if (l.action.kind === 'url') { askOpenUrl(l.action.url, showToast); return; }
    if (l.action.kind === 'named') { goTo(namedTarget(l.action.action, current, pdf.numPages)); return; }
    const t = await resolveDest(pdf, l.action.dest);
    if (t) goTo(t.pageIndex, t.at); else showToast('Este link aponta para um lugar que não existe no documento.');
  }, [showToast]);

  /** Sai do visualizador: volta no histórico; se ele abriu direto (Abrir com), vai para o Início. */
  const realLeave = useCallback(() => {
    setPwInput('');   // G61: a senha digitada não fica no estado depois de sair
    if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) nav(-1); else nav('/', { replace: true });
  }, [nav]);
  /* G82: no navegador/PWA, uma sentinela no histórico faz o voltar do navegador passar pelo backStep */
  const guard = useMemo(() => (Capacitor.isNativePlatform() ? null : createBackGuard(window.history)), []);
  const leave = useCallback(() => { if (!guard || guard.requestLeave()) realLeave(); }, [guard, realLeave]);
  const back = () => (d.ops.length ? setLeaveAsk(true) : leave());
  /** "Salvar" do sair sem salvar. M7: se o usuário mexeu durante a gravação, não sai: avisa e fica (sem rascunho,
      no PDF com senha, isso se perderia; e o aviso sumiria junto com a tela). */
  const saveAndLeave = async () => {
    if (!(await d.save())) return;
    setLeaveAsk(false);
    const left = d.pendingNow();
    if (!left) { leave(); return; }
    showToast(`${plural(left)} ${left === 1 ? 'feita durante a gravação ainda não foi salva' : 'feitas durante a gravação ainda não foram salvas'}. Salve de novo antes de sair.`, d.password ? 'error' : 'info');
  };

  /* botão voltar do Android: um ouvinte só enquanto esta tela existe (fora dela vale o padrão do Capacitor) */
  const backState = useRef({ d, leaveAsk, panel, modeId, leave, setMode: (_: ModeId) => {} });
  backState.current = { d, leaveAsk, panel, modeId, leave, setMode: (m: ModeId) => setMode(m) };
  /** Um passo do voltar (Android ou navegador). Devolve true se saiu. */
  const runBack = useCallback((doLeave: () => void): boolean => {
    const s = backState.current;
    const other = Array.from(document.querySelectorAll('dialog[open]')).pop() as HTMLDialogElement | undefined;
    const step = backStep({
      needPassword: !!s.d.needPassword, draftOffer: !!s.d.draft && !s.d.needPassword, leaveAsk: s.leaveAsk,
      otherDialog: !!other, panel: s.panel, mode: s.modeId, ops: s.d.ops.length,
      topDismissable: backStack.top()?.mode === 'dispensavel', notAllowed: s.d.notAllowed,
    });
    if (step === 'leave' || step === 'keepDraftAndLeave') { doLeave(); return true; }
    if (step === 'closeTop') backStack.back();
    else if (step === 'closeNotAllowed') s.d.notAllowedClose();
    else if (step === 'closeLeaveAsk') setLeaveAsk(false);
    else if (step === 'closeDialog') other?.close();   // o close do <dialog> chega ao onClose como fechamento do usuário (D13)
    else if (step === 'closePanel') setPanel(false);
    else if (step === 'toRead') s.setMode('read');
    else setLeaveAsk(true);
    return false;
  }, []);
  /* D5: Esc (teclado/navegador) na mesma ordem do voltar: camada dispensável de cima, depois o painel lateral */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const step = escStep({
        dialogOpen: !!document.querySelector('dialog[open]'),
        topDismissable: backStack.top()?.mode === 'dispensavel',
        panel: backState.current.panel,
      });
      if (step === 'closeTop') { e.preventDefault(); backStack.back(); }
      else if (step === 'closePanel') { e.preventDefault(); setPanel(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let off: (() => void) | undefined, gone = false;
    App.addListener('backButton', () => { runBack(() => backState.current.leave()); })
      .then(h => { if (gone) void h.remove(); else off = () => { void h.remove(); }; }).catch(() => undefined);
    return () => { gone = true; off?.(); };
  }, [runBack]);
  useEffect(() => {
    if (!guard) return;
    guard.arm();
    const onPop = (e: PopStateEvent) => {
      const r = guard.onPop(e.state);
      if (r === 'leave') realLeave();
      else if (r === 'back' && !runBack(realLeave)) guard.arm();   // a sentinela já saiu: sair = só a navegação real
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [guard, runBack, realLeave]);
  useEffect(() => () => setPwInput(''), [id]);   // G61: trocar de documento também limpa a senha digitada
  const pageIdx = useMemo(() => Array.from({ length: d.pdf?.numPages ?? 0 }, (_, i) => i), [d.pdf]);
  const shown = viewMode === 'single' ? (d.pdf ? [Math.min(v.current, d.pdf.numPages - 1)] : []) : pageIdx;
  const opsByPage = useMemo(() => { const m = new Map<number, EditOp[]>(); for (const o of d.ops) m.set(o.pageIndex, [...(m.get(o.pageIndex) ?? []), o]); return m; }, [d.ops]);
  const hideChrome = !chrome && mode.tapTogglesChrome;
  const { TopActions, BottomBar, Panel } = mode;
  const single = viewMode === 'single';
  const budget = pagePixelBudget(single ? 1 : v.visible.size);   // G14: teto somando as páginas montadas

  return (
    <div className="fixed inset-0 flex flex-col bg-viewer-bg">
      {/* barra superior */}
      <header className={clsx('z-20 flex h-appbar shrink-0 items-center gap-1 bg-viewer-bg px-1 pt-[env(safe-area-inset-top)] text-on-viewer transition-transform duration-base', hideChrome && '-translate-y-full')}>
        <IconButton tone="onViewer" label="Voltar" onClick={back}><ArrowLeft className="h-5 w-5" /></IconButton>
        <h1 className="min-w-0 flex-1 truncate font-doc text-base font-semibold">{d.doc?.name ?? (d.error ? 'Documento' : 'Abrindo…')}</h1>
        {ctx && TopActions && <TopActions ctx={ctx} />}
        {ctx && Panel && <IconButton tone="onViewer" label={panel ? 'Fechar o painel' : 'Páginas e sumário'} active={panel} onClick={() => setPanel(p => !p)}><PanelRight className="h-5 w-5" /></IconButton>}
        {ctx && <ViewMenu viewMode={viewMode} onViewMode={setViewMode} night={night} onNight={x => { void setNight(x); }} zoom={v.zoom} onZoom={z => v.zoomAt(z)} />}
        {d.ops.length > 0 && <Button size="sm" loading={d.saving} onClick={() => d.save()} icon={<Save className="h-4 w-4" />}>Salvar</Button>}
      </header>

      {/* páginas */}
      <div ref={v.scroller} className="relative min-h-0 flex-1 overflow-auto overscroll-contain" style={{ touchAction: 'pan-x pan-y' }}
        // D90: com o painel lateral aberto, o toque nas páginas só fecha o painel (não marca nem abre nada na página)
        onClickCapture={e => { if (panel) { e.stopPropagation(); setPanel(false); } }}
        onClick={e => {
          if (!mode.tapTogglesChrome || document.getSelection()?.toString()) return;
          if (!((e.target as HTMLElement).closest('[data-page]') || e.target === v.scroller.current || e.target === v.content.current)) return;
          clearTimeout(tapTimer.current);
          tapTimer.current = window.setTimeout(() => setChrome(c => !c), 260);
        }}>
        {d.error && <div className="mx-4 mt-16 max-w-md rounded-xl bg-bg sm:mx-auto"><EmptyState icon={<AlertTriangle />} title="Não deu para abrir" text={d.error} action={<Button onClick={leave}>Voltar</Button>} /></div>}
        {(!d.pdf || !viewReady) && !d.error && !d.needPassword && d.bigAsk == null && <div className="pdf-paper mx-auto mt-2 rounded-paper shadow-paper opacity-80 motion-safe:animate-pulse" aria-busy="true" aria-label="Abrindo o documento" style={{ width: Math.min(v.vw - 16, 1000), height: Math.min(v.vw - 16, 1000) * 1.414 }} />}
        {d.pdf && viewReady && (
          <div ref={v.content} className={clsx('flex flex-col gap-2 py-2', single && 'min-h-full justify-center')} style={{ width: Math.max(v.width + 16, v.vw) }}>
            {shown.map(i => {
              const vis = v.visible.has(i);
              return <PageView key={`${i}-${d.pdf!.fingerprints[0]}-${d.bytes?.length}`} pdf={d.pdf!} index={i} width={v.width} ratio={d.ratios[i] ?? 1.414}
                visible={vis} ops={opsByPage.get(i) ?? none} mode={mode} ctx={vis ? ctx : null} register={v.register}
                night={night} onLink={modeId === 'read' ? onLink : undefined} pixelBudget={budget} />;
            })}
          </div>
        )}
      </div>

      {/* indicador de página (+ anterior/próxima na página única) */}
      {d.pdf && viewReady && <div className="pointer-events-none absolute inset-x-0 z-10 flex justify-center" style={{ bottom: pagePillBottom(modeId, barH) }}>
        <span className="flex items-center gap-1 rounded-full bg-viewer-bg/90 text-sm text-on-viewer ring-2 ring-on-viewer/60">
          {single && !hideChrome && <button type="button" aria-label="Página anterior" disabled={v.current <= 0} onClick={() => v.goTo(v.current - 1)}
            className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-45"><ChevronLeft className="h-5 w-5" /></button>}
          <span className={clsx('tabular-nums', single && !hideChrome ? 'px-1' : 'px-3 py-1')} aria-live="polite">{v.current + 1} / {d.pdf.numPages}</span>
          {single && !hideChrome && <button type="button" aria-label="Próxima página" disabled={v.current >= d.pdf.numPages - 1} onClick={() => v.goTo(v.current + 1)}
            className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-45"><ChevronRight className="h-5 w-5" /></button>}
        </span>
      </div>}


      {/* painel lateral do modo */}
      {ctx && Panel && panel && <aside className="absolute bottom-0 right-0 top-appbar z-30 w-full max-w-sm overflow-auto bg-bg text-text shadow-pop"><Panel ctx={ctx} onClose={() => setPanel(false)} /></aside>}

      {/* barra inferior do modo (sem position: o modo pode pôr botões flutuantes com absolute) */}
      {ctx && BottomBar && <div ref={barRef} className={clsx('z-20 shrink-0 transition-transform duration-base', hideChrome && 'translate-y-full')}><BottomBar ctx={ctx} /></div>}

      <LinkDialog toast={showToast} />
      {/* G13: arquivo grande (padrão Adobe/Xodo: avisa e deixa abrir) */}
      <Dialog open={d.bigAsk != null} onClose={leave} title="Arquivo grande" dismiss="dispensavel"
        actions={<><Button variant="secondary" onClick={leave}>Cancelar</Button><Button onClick={d.confirmBig}>Abrir mesmo assim</Button></>}>
        {d.bigAsk != null ? bigWarningText(d.bigAsk) : ''}
      </Dialog>
      {/* senha */}
      <Dialog open={!!d.needPassword} onClose={leave} title="PDF protegido" dismiss="critico"
        actions={<><Button variant="secondary" onClick={leave}>Cancelar</Button><Button onClick={() => d.unlock(pwInput)}>Abrir</Button></>}>
        <div className="mb-3 flex items-center gap-2"><Lock className="h-4 w-4" />Digite a senha para abrir este arquivo.</div>
        <TextField type="password" placeholder="Senha" value={pwInput} onChange={e => setPwInput(e.target.value)} error={d.needPassword?.wrong ? 'Senha incorreta.' : undefined}
          autoComplete="off" onKeyDown={e => { if (e.key === 'Enter') d.unlock(pwInput); }} />
      </Dialog>
      {/* rascunho */}
      <Dialog open={!!d.draft && !d.needPassword} onClose={() => d.recoverDraft(false)} title="Recuperar alterações?" dismiss="critico"
        actions={<><Button variant="secondary" onClick={() => d.recoverDraft(false)}>Descartar</Button><Button disabled={!d.draft?.ops.length} onClick={() => d.recoverDraft(true)}>Recuperar</Button></>}>
        Você deixou {plural((d.draft?.ops.length ?? 0) + (d.draft?.dropped ?? 0))} sem salvar neste arquivo
        {d.draft ? ` em ${new Date(d.draft.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}. Quer continuar de onde parou?
        {d.draft?.stale && <p className="mt-2 text-warning">O arquivo foi modificado depois disso. Confira as alterações antes de salvar.</p>}
        {!!d.draft?.dropped && <p className="mt-2 text-warning">{plural(d.draft.dropped)} {d.draft.dropped === 1 ? 'aponta' : 'apontam'} para páginas que não existem mais e {d.draft.dropped === 1 ? 'será descartada' : 'serão descartadas'}.</p>}
      </Dialog>
      {/* D61: gravação por cima recusada (G09). Padrão dos apps: "Salvar cópia" é a ação principal; nada se perde */}
      <Dialog open={d.notAllowed} onClose={d.notAllowedClose} title={NOT_ALLOWED_TITLE} dismiss="critico"
        actions={<><Button variant="secondary" loading={d.rescanning} disabled={d.saving} onClick={() => { void d.notAllowedRescan(); }}>Procurar PDFs de novo</Button>
          <Button loading={d.saving} disabled={d.rescanning} onClick={() => { void d.notAllowedCopy(); }}>Salvar cópia</Button></>}>
        {NOT_ALLOWED_TEXT}
      </Dialog>
      {/* sair sem salvar */}
      <Dialog open={leaveAsk} onClose={() => setLeaveAsk(false)} title="Salvar as alterações?" dismiss="critico"
        actions={<><Button variant="secondary" disabled={d.saving} onClick={async () => { await d.discard(); setLeaveAsk(false); leave(); }}>Descartar</Button>
          <Button loading={d.saving} onClick={saveAndLeave}>Salvar</Button></>}>
        Você tem {plural(d.ops.length)} que ainda não {d.ops.length === 1 ? 'foi gravada' : 'foram gravadas'} no arquivo.
        {d.saving && <p className="mt-2 text-warning" aria-live="polite">Gravando… aguarde terminar.</p>}
      </Dialog>
    </div>
  );
}
