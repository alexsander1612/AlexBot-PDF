/** S01 Início: atalhos de ferramentas, continuar lendo, recentes e acesso a Favoritos e Configurações. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, ShieldCheck, Settings, Star, StarOff, ChevronRight, History, AlertTriangle, MoreVertical, Eye, Share2, Trash2 } from 'lucide-react';
import { db, DocumentRow, removeDocument } from '../core/db';
import { fmtDate, fmtSize, shortFolder, share } from '../core/files';
import { modoPC } from '../ui/plataforma.ts';
import { registrarSlotInicio } from '../ui/apresentador/slot';
import { FALHA_SALVAR_COPIA_LISTA, ROTULO_SALVAR_COPIA } from '../desktop/textos';
import { cancelarMiniaturas } from '../core/pdf/thumbAuto';
import { showToast } from '../app/toast';
import { userErrorText } from '../settings/errors';
import { DocListItem, Paper, PreviewSheet, SelectionChrome, ThumbsPausedNotice, useLongPress, useSelectionMode, useThumb } from './docs/ui';
import { tools } from '../tools/registry';
import { ROTA_CONVERTER, ROTA_PARA_PDF } from '../tools/convert/rotas';
import { AppBar } from '../ui/chrome';
import { CenaInicio } from '../ui/cena';
import { Button, EmptyState, IconButton, Sheet, SheetItem } from '../ui/primitives';
import { Linhas, Tecla } from '../ui/relevo';

/** Atalhos da Início, nesta ordem. Rótulos curtos: 2 colunas de linhas de 56 px a 360 px (direção Livro-ata). */
const SHORTCUTS: { id: string; short: string }[] = [
  { id: 'merge', short: 'Juntar' },
  { id: 'organize', short: 'Organizar' },
  { id: 'split', short: 'Dividir' },
  { id: 'compress', short: 'Comprimir' },
  { id: 'protect', short: 'Proteger' },
  { id: 'images', short: 'Imagens em PDF' },
];

const pageInfo = (d: DocumentRow) => (d.lastPage !== undefined && d.pages ? `pág. ${d.lastPage + 1} de ${d.pages}` : d.lastPage ? `pág. ${d.lastPage + 1}` : '');

/**
 * Ref da coluna do AlexBot no PC. O QUE FAZ: avisa o módulo slot.ts quando a coluna monta (elemento) e quando desmonta (null).
 * COMO FAZ: é uma função de módulo (mesma identidade a cada render), então o React não a chama de novo à toa.
 */
function aoMontarSlotInicio(elemento: HTMLDivElement | null): void {
  registrarSlotInicio(elemento);
}

export default function HomePage() {
  const nav = useNavigate();
  const [menuFor, setMenuFor] = useState<DocumentRow | null>(null);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<DocumentRow | null>(null);
  useEffect(() => () => cancelarMiniaturas(), []);   // sair da Início cancela as miniaturas da fila
  const recents = useLiveQuery(() => db.documents.orderBy('lastOpenedAt').reverse().filter(d => !!d.lastOpenedAt).limit(30).toArray()
    .catch(() => { setFailed(true); return [] as DocumentRow[]; }), []);
  const favCount = useLiveQuery(() => db.documents.where('favorite').equals(1).count().catch(() => 0), []);

  const shortcuts = useMemo(() =>
    SHORTCUTS.flatMap(s => { const t = tools.find(x => x.id === s.id); return t ? [{ key: t.id, label: s.short, hint: t.description, icon: t.icon, to: t.route }] : []; }),
  []);

  const open = (d: DocumentRow) => (d.missing ? setMenuFor(d) : nav(`/ver/${d.id}`));
  const toggleFav = async (d: DocumentRow) => {
    try { await db.documents.update(d.id, { favorite: d.favorite ? 0 : 1 }); setPreview(p => (p && p.id === d.id ? { ...p, favorite: d.favorite ? 0 : 1 } : p)); }
    catch { showToast({ text: 'Não deu para mudar o favorito. Tente de novo.', tone: 'error' }); }
  };
  const doShare = async (d: DocumentRow) => {
    try { await share(d); } catch (e) { showToast({ text: userErrorText(e, modoPC() ? FALHA_SALVAR_COPIA_LISTA : 'Não deu para compartilhar este arquivo.'), tone: 'error' }); }
  };
  const act = (fn: (d: DocumentRow) => unknown) => () => { const d = menuFor; setMenuFor(null); if (d) void fn(d); };
  const [first, ...rest] = recents ?? [];
  // D90: seleção múltipla nos Recentes (toque longo entra no modo; voltar sai)
  const recentIds = useMemo(() => (recents ?? []).map(d => d.id), [recents]);   // "Continuar lendo" + Recentes (D8)
  const sm = useSelectionMode(recentIds);
  const selectedDocs = useMemo(() => (recents ?? []).filter(d => sm.sel.ids.has(d.id)), [recents, sm.sel]);

  // O conteúdo da Início é o mesmo no PC e no Android; só o PC ganha a coluna do AlexBot ao lado (ver o retorno, no fim).
  const conteudo = (
    <>
      {sm.sel.active
        ? <SelectionChrome selected={selectedDocs} allOn={sm.allOn} onAll={sm.all} onExit={sm.exit} />
        : <AppBar title="Início" actions={<>
            <button type="button" onClick={() => nav('/boas-vindas')}
              className="flex min-h-tap items-center gap-1.5 rounded-md px-2 text-sm font-bold text-ouro-claro focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[-4px] focus-visible:outline-foco">
              <ShieldCheck className="h-5 w-5" aria-hidden />Boas-vindas
            </button>
            <IconButton label="Favoritos" onClick={() => nav('/favoritos')}><Star className="h-5 w-5" /></IconButton>
            <IconButton label="Configurações" onClick={() => nav('/config')}><Settings className="h-5 w-5" /></IconButton>
          </>} />}

      <p className="px-4 pt-2 text-xs text-text-muted">por Alexsander Macedo</p>

      {/* cena do Início (protótipo: variante alta) e as duas conversões em relevo; o gatilho leva ao conversor */}
      <div className="px-4 pt-2">
        {/* No PC o orbe fica centrado (src/styles/pc.css, .inicio-orbe); no celular ocupa a largura toda, como antes. */}
        <div className="inicio-orbe">
          <CenaInicio aoConverter={() => nav(ROTA_CONVERTER)} rotuloAcessivel="Converter: escolher o formato de saída"
            rotuloEsquerda="Sem internet" rotuloDireita="Pronto" pausada={!!menuFor || !!preview} />
        </div>
        <div className="grid grid-cols-2 gap-3 pt-2">
          <Tecla variante="borda-ouro" onClick={() => nav(ROTA_CONVERTER)}><Linhas titulo="PDF em outro formato" /></Tecla>
          <Tecla onClick={() => nav(ROTA_PARA_PDF)}><Linhas titulo="Outro formato em PDF" /></Tecla>
        </div>
      </div>

      {/* atalhos */}
      <section aria-labelledby="h-atalhos" className="px-4 pt-4">
        <div className="flex items-center justify-between">
          <h2 id="h-atalhos" className="text-lg text-text">Ferramentas</h2>
          <button onClick={() => nav('/ferramentas')} className="-mr-2 inline-flex h-12 items-center gap-1 rounded-md px-2 text-sm font-semibold text-accent underline decoration-1 underline-offset-4">
            Ver todas<ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <ul className="grid grid-cols-2 gap-3 pt-3 md:grid-cols-3">
          {shortcuts.map(s => (
            <li key={s.key}>
              <Tecla onClick={() => nav(s.to)} title={s.hint} aria-describedby={`hint-${s.key}`} classeFace="min-h-[56px]">
                <Linhas titulo={s.label} />
                <span id={`hint-${s.key}`} className="sr-only">{s.hint}</span>
              </Tecla>
            </li>
          ))}
        </ul>
      </section>

      <ThumbsPausedNotice />

      {/* estados */}
      {failed && <div className="pt-2"><EmptyState icon={<AlertTriangle />} title="Não deu para ler a lista de recentes" text="Feche e abra o app de novo. Seus arquivos não foram afetados." /></div>}
      {!failed && recents === undefined && (
        <div className="space-y-2 p-4" role="status"><span className="sr-only">Carregando recentes</span>
          <div className="h-28 rounded-lg bg-surface-2 motion-safe:animate-pulse" />
          {Array.from({ length: 3 }, (_, i) => <div key={i} className="h-[80px] rounded-md bg-surface-2 motion-safe:animate-pulse" />)}
        </div>
      )}
      {!failed && recents && recents.length === 0 && (
        <EmptyState icon={<Clock />} title="Nada aberto ainda" text="Os PDFs que você abrir aparecem aqui, já na página onde você parou."
          action={<Button onClick={() => nav('/arquivos')}>Ver meus PDFs</Button>} />
      )}

      {/* continuar lendo */}
      {first && (
        <section aria-labelledby="h-continuar" className="px-4 pt-6">
          <h2 id="h-continuar" className="pb-2 text-lg text-text">Continuar lendo</h2>
          <ContinueCard key={first.id} d={first} onOpen={() => open(first)} onMore={() => setMenuFor(first)}
            onSelect={() => sm.select(first.id)} selecting={sm.sel.active} selected={sm.sel.ids.has(first.id)} />
        </section>
      )}

      {/* favoritos */}
      {!!favCount && (
        <div className="px-4 pt-4">
          <button onClick={() => nav('/favoritos')} className="flex min-h-[56px] w-full items-center gap-3 rounded-lg border border-border px-4 text-left active:bg-surface">
            <Star className="h-5 w-5 shrink-0 fill-fita text-fita" aria-hidden />
            <span className="flex-1 text-base font-medium">Favoritos</span>
            <span className="text-sm text-text-muted">{favCount.toLocaleString('pt-BR')}</span>
            <ChevronRight className="h-5 w-5 text-text-muted" aria-hidden />
          </button>
        </div>
      )}

      {/* recentes */}
      {rest.length > 0 && (
        <section aria-labelledby="h-recentes" className="pt-6">
          <h2 id="h-recentes" className="px-4 pb-1 text-lg text-text">Recentes</h2>
          <ul>{rest.map(d => (
            <li key={d.id}><DocListItem d={d}
              meta={v => (v === 'nao-encontrado' ? 'Arquivo não encontrado' : [v === 'senha' ? 'Protegido por senha' : pageInfo(d), fmtSize(d.sizeBytes), `aberto ${fmtDate(d.lastOpenedAt!)}`].filter(Boolean).join(', '))}
              onOpen={() => open(d)} onMore={() => setMenuFor(d)} onSelect={() => sm.select(d.id)} selecting={sm.sel.active} selected={sm.sel.ids.has(d.id)} /></li>
          ))}</ul>
        </section>
      )}
      <div className="h-4" />

      <Sheet open={!!menuFor} onClose={() => setMenuFor(null)} title={menuFor?.name ?? ''}>
        {menuFor && <>
          {menuFor.missing && <>
            <p className="px-4 pb-2 text-sm text-text-muted">Este arquivo não foi encontrado. Ele pode ter sido movido ou apagado.</p>
            <SheetItem icon={<Trash2 />} onClick={act(async d => {
              try { await removeDocument(d.id); } catch { showToast({ text: 'Não deu para tirar da lista. Tente de novo.', tone: 'error' }); }
            })}>Remover da lista</SheetItem>
          </>}
          {!menuFor.missing && <SheetItem icon={<Eye />} onClick={act(setPreview)}>Pré-visualizar</SheetItem>}
          {!menuFor.missing && <SheetItem icon={<Share2 />} onClick={act(doShare)}>{modoPC() ? ROTULO_SALVAR_COPIA : 'Compartilhar'}</SheetItem>}
          <SheetItem icon={menuFor.favorite ? <StarOff /> : <Star />} onClick={act(toggleFav)}>
            {menuFor.favorite ? 'Tirar dos favoritos' : 'Favoritar'}</SheetItem>
          <SheetItem icon={<History />} onClick={act(async d => {
            try { await db.documents.update(d.id, { lastOpenedAt: undefined }); } catch { showToast({ text: 'Não deu para tirar dos recentes. Tente de novo.', tone: 'error' }); }
          })}>Tirar dos recentes</SheetItem>
        </>}
      </Sheet>
      <PreviewSheet doc={preview} onClose={() => setPreview(null)} onOpen={d => { setPreview(null); open(d); }}
        onShare={d => void doShare(d)} onFavorite={d => void toggleFav(d)} />
    </>
  );
  // Android: a mesma estrutura de antes (uma <div> com o conteúdo).
  if (!modoPC()) return <div>{conteudo}</div>;
  // PC: duas colunas. À esquerda, o conteúdo da Início (com largura menor); à direita, a coluna vazia onde o ApresentadorGlobal
  // desenha o AlexBot grande (por portal). Ela é "sticky" e some quando não há AlexBot (pc.css, bloco "AlexBot GRANDE").
  return (
    <div className="pc-inicio-grade">
      <div className="min-w-0">{conteudo}</div>
      <div ref={aoMontarSlotInicio} className="pc-inicio-alexbot" />
    </div>
  );
}

function ContinueCard({ d, onOpen, onMore, onSelect, selecting, selected }: {
  d: DocumentRow; onOpen: () => void; onMore: () => void; onSelect: () => void; selecting: boolean; selected: boolean;
}) {
  const lp = useLongPress(onSelect);   // D8: o cartão também entra na seleção
  const pct = d.pages && d.lastPage !== undefined ? Math.min(100, Math.round(((d.lastPage + 1) / d.pages) * 100)) : null;
  const ref = useRef<HTMLButtonElement>(null);
  const t = useThumb(d, ref);
  return (
    <div className={`flex items-stretch gap-1 rounded-lg bg-surface ${selected ? 'ring-2 ring-accent' : ''}`}>
      <button ref={ref} {...lp.handlers} aria-pressed={selecting ? selected : undefined}
        onClick={() => { if (lp.fired.current) { lp.fired.current = false; return; } (selecting ? onSelect : onOpen)(); }}
        className="flex min-w-0 flex-1 items-center gap-4 p-3 text-left">
        {/* A FITA (direção Livro-ata §5): marcador ocre que desce pela borda direita da miniatura; o comprimento é quanto já foi lido */}
        <span className="relative shrink-0 pr-2">
          <Paper view={t.view} url={t.url} className="h-[100px] w-[72px]" icon="h-7 w-7" />
          {pct !== null && !d.missing && (
            <span role="progressbar" aria-label="Quanto já foi lido" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
              className="absolute bottom-0 right-0 top-0 w-1.5 overflow-hidden rounded-full bg-surface-2">
              <span className="block w-full rounded-full bg-fita" style={{ height: `${Math.max(pct, 6)}%` }} />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`line-clamp-2 font-doc text-lg [overflow-wrap:anywhere] ${d.missing ? 'text-text-muted line-through' : ''}`}>{d.name}</span>
          <span className="mt-1 block truncate text-sm text-text-muted">
            {d.missing ? 'Arquivo não encontrado' : `${t.view === 'senha' ? 'Protegido por senha, ' : ''}${shortFolder(d.folder)}, aberto ${fmtDate(d.lastOpenedAt!)}`}
          </span>
          {pct !== null && !d.missing && <span className="mt-2 block text-sm font-semibold text-fita">{pageInfo(d)}</span>}
        </span>
      </button>
      {!selecting && <IconButton label={`Mais opções para ${d.name}`} onClick={onMore} className="self-start">
        <MoreVertical className="h-5 w-5" />
      </IconButton>}
    </div>
  );
}
