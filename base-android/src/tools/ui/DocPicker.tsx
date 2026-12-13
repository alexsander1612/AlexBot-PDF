/**
 * Escolher PDF(s) da lista do app (Dexie), com busca sem acento, ou do PC (seletor do sistema).
 * Reaproveitável por qualquer tela:  <DocPicker onPick={docs => …} multiple? exclude? />
 * Lista longa: mostra os 200 primeiros que casam com a busca (refinar a busca acha o resto).
 */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FilePlus2, FileSearch, Search } from 'lucide-react';
import { db, DocumentRow } from '../../core/db';
import { fmtDate, fmtSize, pickFiles, shortFolder } from '../../core/files';
import { Button, EmptyState, FileRow, TextField } from '../../ui/primitives';
import { Notice } from './common';

const LIMIT = 200;
const fold = (s: string) => s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '');

export interface DocPickerProps {
  onPick: (docs: DocumentRow[]) => void;
  multiple?: boolean;
  /** ids que não devem aparecer (ex.: já escolhidos) */
  exclude?: string[];
  /** rótulo do botão de confirmar no modo múltiplo */
  confirmLabel?: (n: number) => string;
  intro?: string;
}

export default function DocPicker({ onPick, multiple, exclude, confirmLabel, intro }: DocPickerProps) {
  const docs = useLiveQuery(() => db.documents.toArray(), [], undefined);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const list = useMemo(() => {
    if (!docs) return undefined;
    const fq = fold(q.trim());
    const ex = new Set(exclude ?? []);
    return docs
      .filter(d => !d.missing && !ex.has(d.id) && (!fq || fold(d.name).includes(fq)))
      .sort((a, b) => (b.lastOpenedAt ?? b.modifiedAt) - (a.lastOpenedAt ?? a.modifiedAt));
  }, [docs, q, exclude]);

  // I-1 (v3): miniaturas da tabela thumbs, só das linhas mostradas (até LIMIT)
  const shownIds = useMemo(() => (list ?? []).slice(0, LIMIT).map(d => d.id), [list]);
  const thumbs = useLiveQuery(async () => {
    const rows = await db.thumbs.bulkGet(shownIds);
    return new Map(rows.flatMap(r => (r ? [[r.id, r.url] as [string, string]] : [])));
  }, [shownIds.join('|')]);

  const fromDevice = async () => {
    setErr(null);
    try {
      const rows = await pickFiles();
      if (!rows.length) return;
      if (multiple) onPick(rows); else onPick([rows[0]]);
    } catch (e) { setErr((e as Error)?.message || 'Não foi possível escolher o arquivo.'); }
  };

  const toggle = (d: DocumentRow) => {
    if (!multiple) { onPick([d]); return; }
    setSel(s => (s.includes(d.id) ? s.filter(x => x !== d.id) : [...s, d.id]));
  };
  const confirm = () => {
    if (!docs) return;
    const byId = new Map(docs.map(d => [d.id, d]));
    onPick(sel.map(id => byId.get(id)!).filter(Boolean));
    setSel([]);
  };

  return (
    <section aria-label="Escolher PDF" className="pb-28">
      <div className="space-y-3 px-4 pt-4">
        {intro && <p className="text-sm text-text-muted">{intro}</p>}
        <TextField id="busca-doc" type="search" placeholder="Buscar pelo nome" aria-label="Buscar PDF pelo nome" value={q}
          onChange={e => setQ(e.target.value)} leading={<Search className="h-5 w-5 text-text-muted" aria-hidden />} />
        <Button variant="secondary" block icon={<FilePlus2 className="h-5 w-5" />} onClick={fromDevice}>Escolher do PC</Button>
        {err && <Notice tone="error">{err}</Notice>}
      </div>
      {list === undefined ? (
        <ul aria-busy="true" aria-label="Carregando lista" className="mt-2">
          {[0, 1, 2, 3].map(i => <li key={i} className="mx-4 my-3 h-12 rounded-md bg-surface-2 motion-safe:animate-pulse" />)}
        </ul>
      ) : list.length === 0 ? (
        <EmptyState icon={<FileSearch />} title={q ? 'Nenhum PDF com esse nome' : 'Nenhum PDF na lista'}
          text={q ? 'Confira a grafia ou escolha um arquivo do PC.' : 'Use "Escolher do PC" ou procure seus PDFs na aba Arquivos.'} />
      ) : (
        <ul className="mt-2" aria-label="PDFs">
          {list.slice(0, LIMIT).map(d => (
            <li key={d.id} aria-selected={multiple ? sel.includes(d.id) : undefined}>
              <FileRow name={d.name} thumb={thumbs?.get(d.id)} selected={sel.includes(d.id)} thumbState={d.thumbState === 'senha' ? 'senha' : undefined}
                meta={d.thumbState === 'senha' ? `Protegido por senha, ${fmtSize(d.sizeBytes)}` : `${shortFolder(d.folder)}, ${fmtSize(d.sizeBytes)}, ${fmtDate(d.modifiedAt)}`} onOpen={() => toggle(d)} />
            </li>
          ))}
          {list.length > LIMIT && <li className="px-4 py-3 text-sm text-text-muted">Mostrando {LIMIT} de {list.length}. Use a busca para achar os outros.</li>}
        </ul>
      )}
      {multiple && sel.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg p-3 pb-[max(env(safe-area-inset-bottom),12px)]">
          <div className="mx-auto max-w-[960px]">
            <Button block size="lg" onClick={confirm}>{confirmLabel ? confirmLabel(sel.length) : `Adicionar ${sel.length}`}</Button>
          </div>
        </div>
      )}
    </section>
  );
}
