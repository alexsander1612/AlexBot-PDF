/**
 * S02 Arquivos e Favoritos. Lista ou grade com miniaturas (spec F2 da Dália; motor F1 da Lia), rolagem virtual,
 * folha de pré-visualização. Miniatura só dos itens visíveis; ao sair da tela, tudo que estava na fila é cancelado.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useNavigationType, Link } from 'react-router-dom';
import { useEntradaEscalonada } from '../ui/movimento';
import { useLiveQuery } from 'dexie-react-hooks';
import { Search, RefreshCw, ArrowDownUp, FolderSearch, FileSearch, SearchX, Star, StarOff, FilePlus2, X, FolderX, AlertTriangle, LayoutGrid, List, Eye, Share2, Trash2 } from 'lucide-react';
import { db, DocumentRow, removeDocument } from '../core/db';
import { accessState, requestAccess, scanDevice, cancelScan, pickFiles, canScanDevice, fmtDate, fmtSize, shortFolder, share, Access } from '../core/files';
import { modoPC } from '../ui/plataforma.ts';
import { FALHA_SALVAR_COPIA_LISTA, ROTULO_SALVAR_COPIA } from '../desktop/textos';
import { cancelarMiniaturas } from '../core/pdf/thumbAuto';
import { AppBar } from '../ui/chrome';
import { Button, Dialog, EmptyState, FileRow, IconButton, ProgressBar, Sheet, SheetItem, TextField } from '../ui/primitives';
import { canIgnoreFolder, ignoreFolder, isUnderIgnored, unignoreFolder, useIgnoredFolders, useSetting } from '../core/settings';
import { showToast } from '../app/toast';
import { userErrorText } from '../settings/errors';
import { scanIsRecent } from '../app/startup';
import { gridLayout, visibleRows, GRID_GAP_X, GRID_SIDE } from './docs/logic';
import { DocListItem, GridCard, PreviewSheet, SelectionChrome, ThumbsPausedNotice, useSelectionMode } from './docs/ui';

type Sort = 'recentes' | 'nome' | 'tamanho';
const ROW_H = 80; // altura fixa de cada linha (FileRow tem min-h 80px: nome em 2 linhas + meta, Onda 3): base da rolagem virtual

/** Rolagem virtual pela janela: devolve o intervalo [início, fim) de linhas (de altura `rowH`) que precisam existir no DOM. */
function useWindowRange(ref: React.RefObject<HTMLElement>, count: number, rowH: number, overscan = 8): [number, number] {
  const [range, setRange] = useState<[number, number]>([0, Math.min(count, 24)]);
  const calcNow = () => {
    const el = ref.current; if (!el) return;
    const [a, b] = visibleRows(el.getBoundingClientRect().top, window.innerHeight, rowH, count, overscan);
    setRange(r => (r[0] === a && r[1] === b ? r : [a, b]));
  };
  useLayoutEffect(() => {
    let frame = 0;
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; calcNow(); }); };
    calcNow();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (frame) cancelAnimationFrame(frame); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, count, rowH, overscan]);
  // a lista pode montar depois (ex.: saiu do estado "carregando" com a mesma contagem): recalcula a cada render (barato)
  useLayoutEffect(() => { calcNow(); });
  return range;
}

/** Largura do contêiner (para a grade). */
function useWidth(ref: React.RefObject<HTMLElement>): number {
  const [w, setW] = useState(() => (typeof window !== 'undefined' ? Math.min(window.innerWidth, 720) : 360));
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export default function FilesPage({ onlyFavorites = false }: { onlyFavorites?: boolean }) {
  const nav = useNavigate();
  const [access, setAccess] = useState<Access | 'checking'>('checking');
  const [scanning, setScanning] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [sort, setSort] = useState<Sort>('recentes');
  const [sortSheet, setSortSheet] = useState(false);
  const [menuFor, setMenuFor] = useState<DocumentRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askIgnore, setAskIgnore] = useState<DocumentRow | null>(null);
  const [preview, setPreview] = useState<DocumentRow | null>(null);
  const [view, setView] = useSetting('filesView');
  const listRef = useRef<HTMLUListElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const width = useWidth(boxRef);
  const ignoredRows = useIgnoredFolders();
  const ignored = useMemo(() => (ignoredRows ?? []).map(r => r.path), [ignoredRows]);
  // sair da tela cancela as miniaturas que ainda estavam na fila
  useEffect(() => () => cancelarMiniaturas(), []);

  const docs = useLiveQuery(() => db.documents.toArray(), [], undefined);
  const lastRun = useLiveQuery(() => db.scanRuns.orderBy('startedAt').last(), []);

  const runScan = async () => {
    setError(null); setScanning(0);
    try { await scanDevice(n => setScanning(n)); }
    catch (e) { setError(userErrorText(e, 'Não deu para procurar os PDFs neste PC. Tente de novo.')); }
    finally { setScanning(null); }
  };

  useEffect(() => {
    (async () => {
      const a = await accessState(); setAccess(a);
      if (a === 'granted') {
        const last = await db.scanRuns.orderBy('startedAt').last();
        if (!scanIsRecent(last?.startedAt, Date.now())) runScan(); // re-varre se a última tem 10 min ou mais (ou relógio voltou)
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = useMemo(() => {
    if (!docs) return [];
    const q = query.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '');
    let l = docs.filter(d => (!onlyFavorites || d.favorite) && (onlyFavorites || !isUnderIgnored(d.folder, ignored)) && (!q || d.name.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '').includes(q)));
    l = l.sort(sort === 'nome' ? (a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true })
      : sort === 'tamanho' ? (a, b) => b.sizeBytes - a.sizeBytes
      : (a, b) => b.modifiedAt - a.modifiedAt);
    return l;
  }, [docs, query, sort, onlyFavorites, ignored]);
  // D90: seleção múltipla (toque longo entra no modo; voltar sai)
  const visibleIds = useMemo(() => list.map(d => d.id), [list]);
  const sm = useSelectionMode(visibleIds);
  const selectedDocs = useMemo(() => list.filter(d => sm.sel.ids.has(d.id)), [list, sm.sel]);
  const grid = view === 'grade';
  const g = gridLayout(width);
  const rows = grid ? Math.ceil(list.length / g.cols) : list.length;
  const rowH = grid ? g.rowH : ROW_H;
  const [from, to] = useWindowRange(listRef, rows, rowH, grid ? 2 : 8);

  const open = (d: DocumentRow) => { if (!d.missing) nav(`/ver/${d.id}`); };
  const toggleFav = async (d: DocumentRow) => {
    try { await db.documents.update(d.id, { favorite: d.favorite ? 0 : 1 }); setPreview(p => (p && p.id === d.id ? { ...p, favorite: d.favorite ? 0 : 1 } : p)); }
    catch { showToast({ text: 'Não deu para mudar o favorito. Tente de novo.', tone: 'error' }); }
  };
  const doShare = async (d: DocumentRow) => {
    try { await share(d); } catch (e) { showToast({ text: userErrorText(e, modoPC() ? FALHA_SALVAR_COPIA_LISTA : 'Não deu para compartilhar este arquivo.'), tone: 'error' }); }
  };
  const removeFromList = async (d: DocumentRow) => {
    try { await removeDocument(d.id); showToast({ text: 'Tirado da lista. O arquivo não existia mais no PC.' }); }
    catch { showToast({ text: 'Não deu para tirar da lista. Tente de novo.', tone: 'error' }); }
  };
  const grant = async () => { const a = await requestAccess(); setAccess(a); if (a === 'granted') runScan(); };
  const pick = async () => { const rows = await pickFiles(); if (rows.length === 1) open(rows[0]); };

  const title = onlyFavorites ? 'Favoritos' : 'Arquivos';
  const bar = searching
    ? <AppBar title={<TextField autoFocus placeholder="Buscar pelo nome" value={query} onChange={e => setQuery(e.target.value)}
        leading={<Search className="h-5 w-5 text-text-muted" />} className="pr-1" />}
        actions={<IconButton label="Fechar busca" onClick={() => { setSearching(false); setQuery(''); }}><X className="h-5 w-5" /></IconButton>} />
    : <AppBar title={title} actions={<>
        <IconButton label={grid ? 'Ver em lista' : 'Ver em grade'} onClick={() => setView(grid ? 'lista' : 'grade')}>
          {grid ? <List className="h-5 w-5" /> : <LayoutGrid className="h-5 w-5" />}</IconButton>
        <IconButton label="Buscar" onClick={() => setSearching(true)}><Search className="h-5 w-5" /></IconButton>
        <IconButton label="Ordenar" onClick={() => setSortSheet(true)}><ArrowDownUp className="h-5 w-5" /></IconButton>
        {canScanDevice && access === 'granted' && <IconButton label="Procurar de novo" disabled={scanning !== null} onClick={runScan}><RefreshCw className="h-5 w-5" /></IconButton>}
        {!canScanDevice && <IconButton label="Abrir PDF do PC" onClick={pick}><FilePlus2 className="h-5 w-5" /></IconButton>}
      </>} />;

  const skeleton = (
    <div aria-busy="true">
      <span className="sr-only" role="status">Procurando PDFs</span>
      {grid
        ? <div className="grid gap-x-3 gap-y-4 px-4 pt-3" style={{ gridTemplateColumns: `repeat(${g.cols}, minmax(0, 1fr))` }} aria-hidden>
            {Array.from({ length: 4 }, (_, i) => <div key={i}><div className="aspect-[1/1.414] rounded-paper bg-surface-2 shadow-paper" /><div className="mt-2 h-3 w-3/4 rounded-sm bg-surface-2" /><div className="mt-1.5 h-2.5 w-1/3 rounded-sm bg-surface-2" /></div>)}
          </div>
        : <div aria-hidden>{Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex h-[80px] items-center gap-3 px-4"><div className="h-[52px] w-10 rounded-paper bg-surface-2 shadow-paper" />
              <div className="flex-1"><div className="h-3 w-2/3 rounded-sm bg-surface-2" /><div className="mt-2 h-2.5 w-1/3 rounded-sm bg-surface-2" /></div></div>))}
          </div>}
    </div>
  );

  let body;
  if (access === 'checking' || docs === undefined || ignoredRows === undefined) {
    body = skeleton;
  } else if (access === 'denied' && !onlyFavorites) {
    body = <EmptyState icon={<FolderSearch />} title="Encontre todos os seus PDFs"
      text="Com o acesso aos arquivos, o app procura PDFs no celular inteiro: Downloads, WhatsApp, documentos e cartão de memória. Nada é enviado para fora do PC."
      action={<div className="flex flex-col gap-2"><Button onClick={grant}>Permitir acesso</Button><Button variant="ghost" onClick={pick}>Só abrir um arquivo</Button></div>} />;
  } else if (list.length === 0 && scanning !== null) {
    body = skeleton;
  } else if (list.length === 0 && error && !query) {
    body = <EmptyState icon={<AlertTriangle className="text-danger" />} title="Não deu para procurar os PDFs" text={error}
      action={<Button onClick={runScan}>Tentar de novo</Button>} />;
  } else if (list.length === 0) {
    body = query ? <EmptyState icon={<SearchX />} title="Nada com esse nome" text={`Nenhum PDF com "${query}" no nome.`} action={<Button variant="secondary" onClick={() => setQuery('')}>Limpar busca</Button>} />
      : onlyFavorites ? <EmptyState icon={<Star />} title="Nenhum favorito ainda" text="Clique em ⋮ ao lado de um arquivo e escolha Favoritar." />
      : access === 'unsupported' ? <EmptyState icon={<FilePlus2 />} title="Abra um PDF" text="Neste PC, escolha os PDFs que você quer abrir." action={<Button onClick={pick}>Escolher PDF</Button>} />
      : <EmptyState icon={<FileSearch />} title="Nenhum PDF encontrado" text="Não achamos PDFs neste PC. Baixe ou receba um e clique em atualizar." action={<Button variant="secondary" onClick={runScan}>Procurar de novo</Button>} />;
  } else if (grid) {
    body = (
      <>
        <p className="px-4 pb-1 pt-3 text-xs text-text-muted">{list.length.toLocaleString('pt-BR')} {list.length === 1 ? 'PDF' : 'PDFs'}{lastRun?.durationMs ? `, procura em ${(lastRun.durationMs / 1000).toFixed(1).replace('.', ',')} s` : ''}</p>
        {/* rolagem virtual por linha da grade */}
        <ul ref={listRef} aria-label={title} className="relative" style={{ height: rows * rowH }}>
          {list.slice(from * g.cols, to * g.cols).map((d, k) => {
            const i = from * g.cols + k, r = Math.floor(i / g.cols), c = i % g.cols;
            return (
              <li key={d.id} aria-setsize={list.length} aria-posinset={i + 1} className="absolute"
                style={{ top: r * rowH, left: GRID_SIDE + c * (g.cell + GRID_GAP_X), width: g.cell }}>
                <GridCard d={d} onOpen={() => (d.missing ? setMenuFor(d) : open(d))} onMore={() => setMenuFor(d)} onSelect={() => sm.select(d.id)} selecting={sm.sel.active} selected={sm.sel.ids.has(d.id)} />
              </li>
            );
          })}
        </ul>
      </>
    );
  } else {
    body = (
      <>
        <p className="px-4 pb-1 pt-3 text-xs text-text-muted">{list.length.toLocaleString('pt-BR')} {list.length === 1 ? 'PDF' : 'PDFs'}{lastRun?.durationMs ? `, procura em ${(lastRun.durationMs / 1000).toFixed(1).replace('.', ',')} s` : ''}</p>
        {/* rolagem virtual: só as linhas visíveis (± folga) existem no DOM; a altura total reserva o espaço */}
        <ul ref={listRef} aria-label={title} className="relative md:mx-auto md:max-w-3xl" style={{ height: list.length * ROW_H }}>
          {list.slice(from, to).map((d, k) => (
            <li key={d.id} aria-setsize={list.length} aria-posinset={from + k + 1}
              className="absolute inset-x-0 overflow-hidden" style={{ top: (from + k) * ROW_H, height: ROW_H }}>
              <DocListItem d={d} onOpen={() => (d.missing ? setMenuFor(d) : open(d))} onMore={() => setMenuFor(d)} onSelect={() => sm.select(d.id)} selecting={sm.sel.active} selected={sm.sel.ids.has(d.id)} />
            </li>
          ))}
        </ul>
      </>
    );
  }

  const filters = (
    <nav aria-label="Filtro" className="flex gap-2 px-4 pt-3">
      {([['/arquivos', 'Todos', false], ['/favoritos', 'Favoritos', true]] as const).map(([to, label, fav]) => {
        const on = fav === onlyFavorites;
        return (
          <Link key={to} to={to} replace aria-current={on ? 'page' : undefined}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm font-medium before:absolute relative before:-inset-y-1.5 before:inset-x-0 ${on ? 'border-accent bg-accent-soft text-accent' : 'border-border text-text-muted'}`}>
            {fav && <Star className={`h-4 w-4 ${on ? 'fill-current' : ''}`} aria-hidden />}{label}
          </Link>
        );
      })}
    </nav>
  );

  const doIgnore = async (d: DocumentRow) => {
    setAskIgnore(null);
    try {
      await ignoreFolder(d.folder);
      showToast({ text: `A pasta ${shortFolder(d.folder)} não aparece mais na lista.`, action: 'Desfazer', onAction: () => { void unignoreFolder(d.folder); } });
    } catch (e) { setError((e as Error).message); }
  };

  /* Entrada escalonada das primeiras linhas (Ritmo): só ao chegar na aba; ao voltar (POP) a lista reaparece como estava.
     Teto de 12 itens: a rolagem virtual mantém só as linhas visíveis, e só as de agora entram. */
  const voltando = useNavigationType() === 'POP';
  const entrada = useEntradaEscalonada<HTMLDivElement>({ seletor: 'li', maximo: 12, ativa: !voltando, quando: list.length > 0 });

  return (
    <div ref={boxRef}>
      {sm.sel.active ? <SelectionChrome selected={selectedDocs} allOn={sm.allOn} onAll={sm.all} onExit={sm.exit} /> : bar}
      {!searching && filters}
      {scanning !== null && (
        <div className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
          <div className="flex-1"><ProgressBar label={`Procurando PDFs… ${scanning.toLocaleString('pt-BR')} encontrados`} /></div>
          <Button size="sm" variant="ghost" onClick={() => cancelScan()}>Parar</Button>
        </div>
      )}
      {error && list.length > 0 && <p role="alert" className="mx-4 mt-3 flex items-start gap-2 rounded-md bg-surface p-3 text-sm text-danger"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="flex-1">{error}</span>
        <button className="-my-3 h-12 px-2 font-semibold" onClick={() => setError(null)}>Fechar</button></p>}
      {!searching && <ThumbsPausedNotice />}
      <div ref={entrada}>{body}</div>
      <Sheet open={sortSheet} onClose={() => setSortSheet(false)} title="Ordenar por">
        {([['recentes', 'Data de modificação'], ['nome', 'Nome'], ['tamanho', 'Tamanho']] as const).map(([k, l]) => (
          <SheetItem key={k} icon={<span className={sort === k ? 'text-accent' : 'opacity-0'}>●</span>} onClick={() => { setSort(k); setSortSheet(false); }}>{l}</SheetItem>
        ))}
      </Sheet>
      <Sheet open={!!menuFor} onClose={() => setMenuFor(null)} title={menuFor?.name ?? ''}>
        {menuFor && <>
          {menuFor.missing && <>
            <p className="px-4 pb-2 text-sm text-text-muted">Este arquivo não foi encontrado. Ele pode ter sido movido ou apagado.</p>
            <SheetItem icon={<Trash2 />} onClick={() => { const d = menuFor; setMenuFor(null); void removeFromList(d); }}>Remover da lista</SheetItem>
          </>}
          {!menuFor.missing && <SheetItem icon={<Eye />} onClick={() => { const d = menuFor; setMenuFor(null); setPreview(d); }}>Pré-visualizar</SheetItem>}
          {!menuFor.missing && <SheetItem icon={<Share2 />} onClick={() => { const d = menuFor; setMenuFor(null); void doShare(d); }}>{modoPC() ? ROTULO_SALVAR_COPIA : 'Compartilhar'}</SheetItem>}
          <SheetItem icon={menuFor.favorite ? <StarOff /> : <Star />} onClick={() => { const d = menuFor; setMenuFor(null); void toggleFav(d); }}>
            {menuFor.favorite ? 'Tirar dos favoritos' : 'Favoritar'}</SheetItem>
          {menuFor.source === 'scan' && canIgnoreFolder(menuFor.folder) && (
            <SheetItem icon={<FolderX />} onClick={() => { setAskIgnore(menuFor); setMenuFor(null); }}>Ignorar esta pasta</SheetItem>
          )}
          <p className="break-all px-4 pb-2 pt-1 text-xs text-text-muted">{menuFor.uri.startsWith('mem:') ? 'Arquivo escolhido' : menuFor.uri}</p>
        </>}
      </Sheet>
      <PreviewSheet doc={preview} onClose={() => setPreview(null)} onOpen={d => { setPreview(null); open(d); }}
        onShare={d => void doShare(d)} onFavorite={d => void toggleFav(d)} />
      <Dialog dismiss="dispensavel" open={!!askIgnore} onClose={() => setAskIgnore(null)} title="Ignorar esta pasta?"
        actions={<><Button variant="ghost" onClick={() => setAskIgnore(null)}>Cancelar</Button><Button onClick={() => askIgnore && doIgnore(askIgnore)}>Ignorar</Button></>}>
        {askIgnore && <>Os PDFs de <strong className="break-all text-text">{shortFolder(askIgnore.folder)}</strong> e das subpastas deixam de aparecer na lista e na procura. Nenhum arquivo é apagado. Para desfazer, use Configurações › Arquivos.</>}
      </Dialog>
    </div>
  );
}
