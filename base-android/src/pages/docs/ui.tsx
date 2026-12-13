/**
 * Peças das telas Início e Arquivos com miniaturas (spec F2 da Dália; motor F1 da Lia em core/pdf/thumbAuto.ts).
 * - useThumb: pede a miniatura só quando o item aparece na tela (IntersectionObserver) e cancela quando sai.
 * - Paper: o "papel" em cada estado (carregando, ok, senha, grande, falhou, desligado, não encontrado).
 * - GridCard: cartão da grade. PreviewSheet: folha com as primeiras páginas, Abrir, Compartilhar, Favoritar, Detalhes.
 * Segurança: PDF com senha nunca mostra imagem (G07); o motor tem as travas da DB-3 (teto, tempo, 1 por vez).
 */
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import clsx from 'clsx';
import { Check, CheckCheck, FileText, FolderInput, FolderOpen, ImageOff, Info, ListX, Lock, MoreVertical, Share2, Star, StarOff, Trash2, X } from 'lucide-react';
import { db, type DocumentRow } from '../../core/db';
import { useLiveQuery } from 'dexie-react-hooks';
import { arquivoDisponivel, fmtDate, fmtSize, shortFolder } from '../../core/files';
import { isAbort, miniaturasPausadas, pedirMiniatura, previaPaginas, retomarMiniaturas, PREVIEW_PAGES } from '../../core/pdf/thumbAuto';
import { clearToasts, showToast } from '../../app/toast';
import { Button, FileRow, IconButton, Sheet, SheetItem } from '../../ui/primitives';
import { AppBar } from '../../ui/chrome';
import { modoPC, textoDePlataforma } from '../../ui/plataforma.ts';
import { backStack } from '../../app/backStack';
import { userErrorText } from '../../settings/errors';
import { allSelected, countLabel, enterSelection, EMPTY_SELECTION, partialText, pruneSelection, selectAll, toggleSelected, type Selection } from './selection';
import { BulkError, deleteSelected, moveDestinations, moveSelected, removeFromList, shareSelected, type BulkResult } from './bulk';
import { fromResult, initialThumb, metaLine, thumbLabel, thumbTrigger, type ThumbView } from './logic';

export type ThumbStateView = { view: ThumbView; url?: string };

/* "geração" das miniaturas: sobe ao retomar depois da pausa (S-B3b), para os itens 'desligado' pedirem de novo */
let thumbGen = 0;
const genListeners = new Set<() => void>();
const subscribeGen = (fn: () => void) => { genListeners.add(fn); return () => { genListeners.delete(fn); }; };
const getGen = () => thumbGen;

/** Estado da miniatura de `d`; só pede ao motor quando o elemento `ref` está visível. */
export function useThumb(d: DocumentRow, ref: RefObject<Element>): ThumbStateView {
  const gen = useSyncExternalStore(subscribeGen, getGen, getGen);
  // I-1 (v3): a miniatura vem da tabela thumbs, só deste documento (a lista não carrega mais as imagens)
  const stored = useLiveQuery(async () => ({ url: (await db.thumbs.get(d.id))?.url }), [d.id]);
  // arquivo escolhido que não está mais na memória (o app reiniciou) = não encontrado, mesmo com 'falhou' antigo gravado
  const ausente = !!d.missing || !arquivoDisponivel(d.uri);
  const src = { missing: ausente, thumbState: d.thumbState, url: stored?.url };
  const trigger = stored === undefined ? 'lendo' : thumbTrigger(src);
  const [st, setSt] = useState<ThumbStateView>(() => initialThumb(src) ?? { view: 'carregando' });
  const urlRef = useRef(src.url); urlRef.current = src.url;
  // O efeito abaixo roda só com [d.id, trigger, gen]. Por isso ausente e thumbState entram por ref (o valor da renderização atual).
  const estadoRef = useRef({ ausente, thumbState: d.thumbState }); estadoRef.current = { ausente, thumbState: d.thumbState };
  useEffect(() => {
    if (trigger === 'lendo') return;                      // ainda lendo a tabela thumbs: espera
    const { ausente: ausenteAtual, thumbState } = estadoRef.current;
    const init = initialThumb({ missing: ausenteAtual, thumbState, url: urlRef.current });
    if (init) { setSt(init); return; }
    setSt({ view: 'carregando' });
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let ctrl: AbortController | null = null;
    const io = new IntersectionObserver(entries => {
      const visible = entries.some(e => e.isIntersecting);
      if (visible && !ctrl) {
        const c = new AbortController(); ctrl = c;
        pedirMiniatura(d.id, { signal: c.signal })
          .then(r => { if (!c.signal.aborted) setSt(fromResult(r)); })
          .catch(e => { if (!isAbort(e) && !c.signal.aborted) setSt({ view: 'falhou' }); });
      } else if (!visible && ctrl) { ctrl.abort(); ctrl = null; }
    });
    io.observe(el);
    return () => { io.disconnect(); ctrl?.abort(); };
    // C-1: só o gatilho (não o thumbState cru): 'tentando' gravado pelo motor não reinicia nem cancela o pedido
  }, [d.id, trigger, gen, ref]); // ref é um objeto estável do chamador (useRef): incluí-lo não muda quando o efeito roda
  return st;
}

/**
 * Aviso discreto quando as miniaturas automáticas ficaram pausadas depois de uma queda do app (S-B3b, D69).
 * "Mostrar miniaturas" retoma e faz os itens à vista pedirem de novo.
 */
export function ThumbsPausedNotice() {
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    miniaturasPausadas().then(p => { if (alive) setPaused(p); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!paused) return null;
  return (
    <div role="status" className="mx-4 mt-3 flex items-center gap-3 rounded-md bg-surface py-1 pl-3 pr-1 text-sm">
      <ImageOff className="h-5 w-5 shrink-0 text-text-muted" aria-hidden />
      <span className="flex-1 py-2 text-text-muted">As miniaturas foram pausadas porque o app fechou ao preparar uma delas.</span>
      <button type="button" disabled={busy} className="h-12 shrink-0 rounded-md px-3 font-semibold text-accent disabled:opacity-60"
        onClick={async () => {
          setBusy(true);
          try {
            const r = await retomarMiniaturas();
            if (r.ok) { setPaused(false); thumbGen++; for (const l of [...genListeners]) l(); }
            else showToast({ text: r.motivo, tone: 'error' }); // O-5: recusado, o aviso fica e o motivo aparece
          } catch { showToast({ text: 'Não deu para retomar as miniaturas. Tente de novo.', tone: 'error' }); }
          finally { setBusy(false); }
        }}>Mostrar miniaturas</button>
    </div>
  );
}

/** O papel em cada estado (spec §1). `fit`: cover (lista/cartão) ou contain (grade, página em paisagem). */
export function Paper({ view, url, className, icon = 'h-8 w-8', fit = 'cover', favorite }: {
  view: ThumbView; url?: string; className?: string; icon?: string; fit?: 'cover' | 'contain'; favorite?: boolean;
}) {
  const grey = view === 'carregando' || view === 'senha' || view === 'nao-encontrado';
  const label = thumbLabel(view);
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      className={clsx('relative flex items-center justify-center overflow-hidden rounded-paper shadow-paper',
        grey ? 'bg-surface-2' : 'pdf-paper', view === 'carregando' && 'motion-safe:animate-pulse', className)}>
      {view === 'ok' && url && <img src={url} alt="" draggable={false} className={clsx('h-full w-full object-top', fit === 'cover' ? 'object-cover' : 'object-contain')} />}
      {view === 'senha' && <Lock className={clsx(icon, 'text-text-muted')} aria-hidden />}
      {(view === 'grande' || view === 'falhou' || view === 'desligado' || (view === 'ok' && !url)) && <FileText className={clsx(icon, 'pdf-paper-muted')} aria-hidden />}
      {view === 'nao-encontrado' && <FileText className={clsx(icon, 'text-text-muted opacity-50')} aria-hidden />}
      {favorite && (
        <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-bg">
          <Star className="h-4 w-4 fill-fita text-fita" aria-label="Favorito" />
        </span>
      )}
    </span>
  );
}

/** Linha da lista (Arquivos e Recentes) com miniatura sob demanda. `meta(view)` monta a 2ª linha; padrão: tamanho e data. */
export function DocListItem({ d, meta, onOpen, onMore, onSelect, selecting, selected }: {
  d: DocumentRow; meta?: (view: ThumbView) => string; onOpen: () => void; onMore: () => void;
  /** D90: toque longo (e, no modo seleção, o toque) marca/desmarca. */
  onSelect?: () => void; selecting?: boolean; selected?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const t = useThumb(d, ref);
  return (
    <div ref={ref}>
      <FileRow name={d.name} meta={meta ? meta(t.view) : metaLine(t.view, fmtSize(d.sizeBytes), fmtDate(d.modifiedAt))} thumb={t.url} thumbState={t.view}
        favorite={!!d.favorite} missing={d.missing} selected={selected}
        onOpen={selecting && onSelect ? onSelect : onOpen} onMore={selecting ? undefined : onMore} onLongPress={onSelect} />
    </div>
  );
}

/** Toque longo (500 ms) sem atrapalhar o toque simples nem a rolagem. */
export function useLongPress(fn?: () => void) {
  const t = useRef<number>();
  const fired = useRef(false);
  const clear = () => clearTimeout(t.current);
  return {
    fired,
    handlers: fn ? {
      onPointerDown: () => { fired.current = false; t.current = window.setTimeout(() => { fired.current = true; fn(); }, 500); },
      onPointerUp: clear, onPointerLeave: clear, onPointerCancel: clear,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    } : {},
  };
}

/** Cartão da grade (spec §3): papel A4 + nome (2 linhas) + tamanho; ⋮ ao lado do nome. */
export function GridCard({ d, onOpen, onMore, onSelect, selecting, selected }: {
  d: DocumentRow; onOpen: () => void; onMore: () => void; onSelect?: () => void; selecting?: boolean; selected?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const t = useThumb(d, ref);
  const lp = useLongPress(onSelect);
  const tap = selecting && onSelect ? onSelect : onOpen;
  const missing = t.view === 'nao-encontrado';
  return (
    <div className="flex flex-col">
      <button ref={ref} type="button" {...lp.handlers} onClick={() => { if (lp.fired.current) { lp.fired.current = false; return; } tap(); }}
        aria-pressed={selecting ? !!selected : undefined}
        aria-label={[d.name, missing && 'arquivo não encontrado', t.view === 'senha' && 'protegido por senha', d.favorite && 'favorito'].filter(Boolean).join(', ')}
        className="group relative rounded-paper text-left focus-visible:outline-none">
        <Paper view={t.view} url={t.url} fit="contain" favorite={!!d.favorite} icon={t.view === 'senha' ? 'h-8 w-8' : 'h-10 w-10'}
          className={clsx('aspect-[1/1.414] w-full group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent',
            selected && 'ring-2 ring-accent ring-offset-2 ring-offset-bg')} />
        {selecting && (
          <span className={clsx('pointer-events-none absolute left-1 top-1 flex h-6 w-6 items-center justify-center rounded-full border-2',
            /* fica SOBRE o papel (sempre branco): cores fixas de papel nos dois temas (D3 da revisão D90) */
            selected ? 'border-on-paper-muted bg-on-paper-muted text-paper' : 'border-on-paper-muted bg-paper')} aria-hidden>
            {selected && <Check className="h-4 w-4" />}
          </span>
        )}
      </button>
      <div className="flex items-start gap-1 pt-2">
        <button type="button" onClick={tap} tabIndex={-1} aria-hidden className="flex min-h-12 min-w-0 flex-1 flex-col justify-start text-left">
          <span className={clsx('line-clamp-2 break-all text-sm font-semibold', missing && 'text-text-muted line-through')}>{d.name}</span>
          <span className="block text-xs text-text-muted">{missing ? 'Arquivo não encontrado' : t.view === 'senha' ? `Protegido por senha, ${fmtSize(d.sizeBytes)}` : fmtSize(d.sizeBytes)}</span>
        </button>
        {!selecting && <IconButton label={`Mais opções para ${d.name}`} onClick={onMore} className="-mr-2 -mt-2 shrink-0"><MoreVertical className="h-5 w-5" /></IconButton>}
      </div>
    </div>
  );
}

type Preview = { tipo: 'carregando' } | { tipo: 'ok'; urls: string[] } | { tipo: 'senha' | 'grande' | 'falhou' };

/** Folha de pré-visualização (spec §6). Ao fechar, a prévia é cancelada. */
export function PreviewSheet({ doc, onClose, onOpen, onShare, onFavorite }: {
  doc: DocumentRow | null; onClose: () => void; onOpen: (d: DocumentRow) => void; onShare: (d: DocumentRow) => void; onFavorite: (d: DocumentRow) => void;
}) {
  const [pv, setPv] = useState<Preview>({ tipo: 'carregando' });
  const [details, setDetails] = useState(false);
  const id = doc?.id;
  // O efeito roda só quando o id muda; o doc é lido por ref, o da renderização que trocou o id (mesmo valor de antes).
  const docRef = useRef(doc); docRef.current = doc;
  useEffect(() => {
    const doc = docRef.current;
    setDetails(false);
    if (!doc) return;
    if (doc.missing) { setPv({ tipo: 'falhou' }); return; }
    if (doc.thumbState === 'senha') { setPv({ tipo: 'senha' }); return; }
    setPv({ tipo: 'carregando' });
    const c = new AbortController();
    const width = Math.round(120 * Math.min(3, window.devicePixelRatio || 1));
    previaPaginas(doc.id, { pages: PREVIEW_PAGES, width, signal: c.signal })
      .then(r => { if (!c.signal.aborted) setPv(r); })
      .catch(e => { if (!isAbort(e) && !c.signal.aborted) setPv({ tipo: 'falhou' }); });
    return () => c.abort();
  }, [id]);

  const meta = doc ? [shortFolder(doc.folder), fmtSize(doc.sizeBytes), doc.pages ? `${doc.pages.toLocaleString('pt-BR')} ${doc.pages === 1 ? 'página' : 'páginas'}` : ''].filter(Boolean).join(', ') : '';
  return (
    <Sheet open={!!doc} onClose={onClose} title={doc?.name ?? ''}>
      {doc && <>
        <p className="px-4 pb-3 text-sm text-text-muted">{doc.missing ? 'Arquivo não encontrado' : meta}</p>
        <div className="px-4 pb-4">
          {pv.tipo === 'carregando' && (
            <div className="flex gap-3 overflow-hidden" role="status"><span className="sr-only">Carregando a prévia</span>
              {Array.from({ length: PREVIEW_PAGES }, (_, i) => <span key={i} className="aspect-[1/1.414] w-[120px] shrink-0 rounded-paper bg-surface-2 shadow-paper motion-safe:animate-pulse" aria-hidden />)}
            </div>
          )}
          {pv.tipo === 'ok' && (
            <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1" aria-label="Primeiras páginas">
              {pv.urls.map((u, i) => (
                <li key={i} className="w-[120px] shrink-0">
                  <span className="pdf-paper block aspect-[1/1.414] overflow-hidden rounded-paper shadow-paper">
                    <img src={u} alt={`Página ${i + 1}`} className="h-full w-full object-contain object-top" />
                  </span>
                  <span className="mt-1 block text-center text-xs text-text-muted" aria-hidden>{i + 1}</span>
                </li>
              ))}
            </ul>
          )}
          {pv.tipo === 'senha' && (
            <div className="flex items-center gap-4">
              <Paper view="senha" className="aspect-[1/1.414] w-[72px] shrink-0" />
              <p className="text-sm text-text-muted">Protegido por senha. Abra para digitar a senha.</p>
            </div>
          )}
          {pv.tipo === 'grande' && <p className="text-sm text-text-muted">Arquivo grande: a prévia fica desligada para não travar {textoDePlataforma('o aparelho', 'o PC')}.</p>}
          {pv.tipo === 'falhou' && <p className="text-sm text-text-muted">{doc.missing ? 'Ele pode ter sido movido ou apagado.' : 'Não deu para mostrar a prévia deste arquivo.'}</p>}
        </div>
        <div className="space-y-2 px-4 pb-2">
          <Button block size="lg" disabled={doc.missing} onClick={() => onOpen(doc)}>Abrir</Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="lg" disabled={doc.missing} icon={<Share2 className="h-5 w-5" />} onClick={() => onShare(doc)}>{modoPC() ? 'Salvar uma cópia' : 'Compartilhar'}</Button>
            <Button variant="secondary" size="lg" icon={doc.favorite ? <StarOff className="h-5 w-5" /> : <Star className="h-5 w-5" />} onClick={() => onFavorite(doc)}>
              {doc.favorite ? 'Tirar dos favoritos' : 'Favoritar'}</Button>
          </div>
        </div>
        <SheetItem icon={<Info />} onClick={() => setDetails(v => !v)}>{details ? 'Ocultar detalhes' : 'Detalhes'}</SheetItem>
        {details && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-4 pb-3 text-sm">
            <dt className="text-text-muted">Local</dt><dd className="break-all">{doc.uri.startsWith('mem:') ? 'Arquivo escolhido' : doc.uri}</dd>
            <dt className="text-text-muted">Tamanho</dt><dd>{fmtSize(doc.sizeBytes)}</dd>
            <dt className="text-text-muted">Modificado</dt><dd>{fmtDate(doc.modifiedAt)}</dd>
            {doc.pages ? <><dt className="text-text-muted">Páginas</dt><dd>{doc.pages.toLocaleString('pt-BR')}</dd></> : null}
            {doc.lastOpenedAt ? <><dt className="text-text-muted">Aberto</dt><dd>{fmtDate(doc.lastOpenedAt)}</dd></> : null}
          </dl>
        )}
      </>}
    </Sheet>
  );
}

/* ---------- seleção múltipla (D90) ---------- */

/** Estado do modo seleção; enquanto ativo, o voltar do Android sai do modo (camada dispensável). */
export function useSelectionMode(visibleIds: readonly string[]) {
  const [sel, setSel] = useState<Selection>(EMPTY_SELECTION);
  const key = visibleIds.join('|');
  // Os ids visíveis vêm por ref: o efeito roda só quando o conteúdo (key) muda, com a lista dessa renderização.
  const idsRef = useRef(visibleIds); idsRef.current = visibleIds;
  useEffect(() => { const ids = idsRef.current; setSel(s => pruneSelection(s, ids)); }, [key]);
  useEffect(() => (sel.active ? backStack.push('dispensavel', () => setSel(EMPTY_SELECTION)) : undefined), [sel.active]);
  return {
    sel,
    select: (id: string) => setSel(s => (s.active ? toggleSelected(s, id) : enterSelection(id))),
    all: () => setSel(s => selectAll(s, visibleIds)),
    exit: () => setSel(EMPTY_SELECTION),
    allOn: allSelected(sel, visibleIds),
  };
}

/**
 * Barra do modo seleção (no lugar da barra do topo): X, contador, Selecionar tudo, Enviar, Mover, Apagar e ⋮ com
 * "Remover da lista". Mostra também a folha de destino do Mover. Apagar e Mover pedem confirmação NATIVA (Vigia);
 * "Remover da lista" não apaga arquivo (sem confirmação, como antes no ⋮).
 */
export function SelectionChrome({ selected, allOn, onAll, onExit }: {
  selected: DocumentRow[]; allOn: boolean; onAll: () => void; onExit: () => void;
}) {
  const [moveOpen, setMoveOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = selected.length;
  const run = async (kind: 'apagar' | 'mover' | 'remover' | 'enviar', fn: () => Promise<BulkResult | null>) => {
    if (busy || n === 0) return;
    clearToasts();                                  // D6: o aviso da ação anterior sai
    setBusy(true);
    try {
      const r = await fn();
      if (r === null) return;                       // cancelou no diálogo do Android: nada muda
      if (kind === 'enviar') { if (r.failed) showToast({ tone: 'error', text: partialText(kind, r.ok, r.failed, r.reasons) }); return; }
      showToast({ tone: r.failed || r.reasons.length ? 'error' : 'success', text: partialText(kind, r.ok, r.failed, r.reasons) });
      if (!r.failed) onExit();                      // PARTIAL: fica no modo com o que não deu certo
    } catch (e) {
      showToast({ tone: 'error', text: e instanceof BulkError ? e.message : userErrorText(e, 'Não deu para concluir. Tente de novo.') });
    } finally { setBusy(false); }
  };
  // pastas: as conhecidas do banco inteiro (a Início só tem os recentes), filtradas pelo nativo, só ao abrir a folha
  const [targets, setTargets] = useState<string[] | null>(null);
  const selecionadosRef = useRef(selected); selecionadosRef.current = selected;
  useEffect(() => {
    if (!moveOpen) { setTargets(null); return; }
    const selecionados = selecionadosRef.current;   // a seleção da renderização que abriu a folha
    let alive = true;
    db.documents.toArray().then(all => moveDestinations(all, selecionados)).then(t => { if (alive) setTargets(t); })
      .catch(e => { if (alive) { setTargets([]); showToast({ tone: 'error', text: userErrorText(e, 'Não deu para listar as pastas. Tente de novo.') }); } });
    return () => { alive = false; };
  }, [moveOpen]);
  return (
    <>
      <AppBar title={<span aria-live="polite"><span className="sr-only">{countLabel(n)}</span>
        {/* D2: no celular só o número (padrão Google Files), sempre inteiro; o texto completo a partir de sm */}
        <span aria-hidden className="text-xl tabular-nums sm:hidden">{n}</span><span aria-hidden className="hidden sm:inline">{countLabel(n)}</span></span>}
        leading={<IconButton label="Sair da seleção" onClick={onExit}><X className="h-5 w-5" /></IconButton>}
        actions={<>
          <IconButton label={allOn ? 'Desmarcar tudo' : 'Selecionar tudo'} onClick={onAll}><CheckCheck className="h-5 w-5" /></IconButton>
          {!modoPC() && <IconButton label="Enviar" disabled={!n || busy} onClick={() => void run('enviar', () => shareSelected(selected))}><Share2 className="h-5 w-5" /></IconButton>}
          <IconButton label="Mover para pasta" disabled={!n || busy} onClick={() => setMoveOpen(true)} className="max-sm:hidden"><FolderInput className="h-5 w-5" /></IconButton>
          <IconButton label="Apagar" disabled={!n || busy} onClick={() => void run('apagar', () => deleteSelected(selected))}><Trash2 className="h-5 w-5" /></IconButton>
          <IconButton label="Mais ações da seleção" disabled={!n || busy} onClick={() => setMore(true)}><MoreVertical className="h-5 w-5" /></IconButton>
        </>} />
      <Sheet open={more} onClose={() => setMore(false)} title={countLabel(n)}>
        {/* D2: abaixo de sm o Mover sai da barra e fica aqui (mesma ação) */}
        <div className="sm:hidden"><SheetItem icon={<FolderInput />} onClick={() => { setMore(false); setMoveOpen(true); }}>Mover para pasta</SheetItem></div>
        <SheetItem icon={<ListX />} onClick={() => { setMore(false); void run('remover', () => removeFromList(selected)); }}>Remover da lista (o arquivo fica no PC)</SheetItem>
      </Sheet>
      <Sheet open={moveOpen} onClose={() => setMoveOpen(false)} title="Mover para">
        {targets === null && <p role="status" className="px-4 py-3 text-sm text-text-muted">Procurando pastas…</p>}
        {(targets ?? []).map(p => (
          <SheetItem key={p} icon={<FolderOpen />} onClick={() => { setMoveOpen(false); void run('mover', () => moveSelected(selected, p)); }}>
            <span className="block truncate">{shortFolder(p)}</span>
          </SheetItem>
        ))}
        {targets?.length === 0 && <p className="px-4 py-3 text-sm text-text-muted">Nenhuma outra pasta disponível para mover.</p>}
      </Sheet>
    </>
  );
}

