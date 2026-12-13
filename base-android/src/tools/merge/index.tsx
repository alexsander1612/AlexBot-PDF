/**
 * S14 Juntar PDFs: /ferramentas/juntar
 * Escolher 2+ arquivos (lista do app ou aparelho), ordenar (botões subir/descer), senha por arquivo,
 * aviso de campos de formulário com o mesmo nome, juntar no worker → files.saveNew → /ver/:id.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Combine, FilePlus2, KeyRound, Lock, X } from 'lucide-react';
import type { DocumentRow } from '../../core/db';
import { readBytes } from '../../core/files';
import { mergePdfs } from '../../core/edit';
import { loadPdf, NeedPasswordError } from '../../core/pdf/engine';
import { Button, EmptyState, IconButton } from '../../ui/primitives';
import { textoDePlataforma } from '../../ui/plataforma.ts';
import DocPicker from '../ui/DocPicker';
import { hasRestrictions } from './restrictions';
import { Notice, PasswordDialog, ToolFrame, Working, baseName, errorText, saveResult } from '../ui/common';

type Entry = {
  doc: DocumentRow;
  state: 'loading' | 'ready' | 'password' | 'error';
  bytes?: Uint8Array; password?: string; pages?: number; fields?: string[]; error?: string; wrong?: boolean;
  /** G90: abre sem senha, mas o autor restringiu algo (imprimir, copiar...); o juntado sai sem essas restrições */
  restricted?: boolean;
};

/** Nomes de campo de topo ("cliente" em "cliente.nome") que aparecem em mais de um arquivo. */
function duplicateFieldNames(entries: Entry[]): string[] {
  const seen = new Map<string, number>(); const dup = new Set<string>();
  entries.forEach((e, i) => {
    for (const n of new Set((e.fields ?? []).map(f => f.split('.')[0]))) {
      if (seen.has(n) && seen.get(n) !== i) dup.add(n); else seen.set(n, i);
    }
  });
  return [...dup];
}

export default function MergePage() {
  const nav = useNavigate();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [picking, setPicking] = useState(false);
  const [askPw, setAskPw] = useState<string | null>(null); // doc.id
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const patch = (id: string, p: Partial<Entry>) => alive.current && setEntries(es => es.map(e => (e.doc.id === id ? { ...e, ...p } : e)));

  /** Lê os bytes e confere no pdf.js: páginas, senha e nomes dos campos (para o aviso de duplicados). */
  const inspect = async (doc: DocumentRow, bytes?: Uint8Array, password?: string) => {
    try {
      const b = bytes ?? await readBytes(doc.uri);
      try {
        const pdf = await loadPdf(b, password);
        let fields: string[] = [];
        try { fields = Object.keys((await pdf.getFieldObjects()) ?? {}); } catch { /* sem formulário */ }
        let restricted = false;
        if (!password) { try { restricted = hasRestrictions(await pdf.getPermissions()); } catch { /* sem /P legível: sem aviso */ } }
        const pages = pdf.numPages;
        await pdf.destroy();
        patch(doc.id, { state: 'ready', bytes: b, password, pages, fields, error: undefined, wrong: false, restricted });
      } catch (e) {
        if (e instanceof NeedPasswordError) patch(doc.id, { state: 'password', bytes: b, wrong: e.wrong });
        else throw e;
      }
    } catch (e) { patch(doc.id, { state: 'error', error: errorText(e) }); }
  };

  const add = (docs: DocumentRow[]) => {
    setPicking(false); setError(null);
    const fresh = docs.filter(d => !entries.some(e => e.doc.id === d.id));
    setEntries(es => [...es, ...fresh.map(doc => ({ doc, state: 'loading' as const }))]);
    for (const d of fresh) void inspect(d);
  };
  const move = (i: number, d: -1 | 1) => setEntries(es => {
    const j = i + d; if (j < 0 || j >= es.length) return es;
    const n = es.slice(); [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const remove = (id: string) => setEntries(es => es.filter(e => e.doc.id !== id));

  const ready = entries.filter(e => e.state === 'ready');
  const canMerge = entries.length >= 2 && ready.length === entries.length && !busy;
  const dups = duplicateFieldNames(ready);
  const totalPages = ready.reduce((n, e) => n + (e.pages ?? 0), 0);
  const anyLocked = ready.some(e => e.password);
  const restricted = ready.filter(e => e.restricted);

  const merge = async () => {
    setError(null); setBusy(true);
    try {
      const out = await mergePdfs(entries.map(e => ({ bytes: e.bytes!, password: e.password })));
      const row = await saveResult(`${baseName(entries[0].doc.name)} (juntado).pdf`, out, totalPages);
      nav(`/ver/${row.id}`, { replace: true });
    } catch (e) { setError(errorText(e)); } finally { if (alive.current) setBusy(false); }
  };

  if (picking) {
    return (
      <ToolFrame title="Adicionar PDFs" onBack={() => setPicking(false)}>
        <DocPicker multiple exclude={entries.map(e => e.doc.id)} onPick={add} confirmLabel={n => `Adicionar ${n} ${n === 1 ? 'arquivo' : 'arquivos'}`}
          intro={textoDePlataforma('Toque nos PDFs para marcar. Você pode mudar a ordem depois.', 'Clique nos PDFs para marcar. Você pode mudar a ordem depois.')} />
      </ToolFrame>
    );
  }

  const pwEntry = entries.find(e => e.doc.id === askPw);
  return (
    <ToolFrame title="Juntar PDFs">
      <div className="space-y-4 p-4 pb-32">
        {entries.length === 0 ? (
          <EmptyState icon={<Combine />} title="Junte vários PDFs em um"
            text="Escolha dois ou mais arquivos. As páginas entram na ordem da lista, com anotações e campos."
            action={<Button icon={<FilePlus2 className="h-5 w-5" />} onClick={() => setPicking(true)}>Escolher PDFs</Button>} />
        ) : (
          <>
            <p className="text-sm text-text-muted">{entries.length} {entries.length === 1 ? 'arquivo' : 'arquivos'}{totalPages ? ` · ${totalPages} páginas` : ''}. A ordem da lista é a ordem do resultado.</p>
            <ol className="space-y-2" aria-label="Arquivos a juntar, em ordem">
              {entries.map((e, i) => (
                <li key={e.doc.id} className="flex items-center gap-1 rounded-md border border-border bg-bg py-1 pl-3">
                  <span className="w-6 shrink-0 text-sm font-semibold text-text-muted" aria-hidden>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base font-medium" title={e.doc.name}>{e.doc.name}</div>
                    <div className="text-xs text-text-muted" aria-live="polite">
                      {e.state === 'loading' && 'Conferindo…'}
                      {e.state === 'ready' && <>{e.pages} {e.pages === 1 ? 'página' : 'páginas'}{e.password && <> · <Lock className="inline h-3 w-3" aria-hidden /> senha informada</>}{e.restricted && ' · com restrições do autor'}</>}
                      {e.state === 'password' && <span className="text-warning">Protegido: informe a senha</span>}
                      {e.state === 'error' && <span className="text-danger">{e.error}</span>}
                    </div>
                  </div>
                  {e.state === 'password' && <IconButton label={`Informar a senha de ${e.doc.name}`} onClick={() => setAskPw(e.doc.id)}><KeyRound className="h-5 w-5" /></IconButton>}
                  <IconButton label={`Subir ${e.doc.name}`} disabled={i === 0 || busy} onClick={() => move(i, -1)}><ArrowUp className="h-5 w-5" /></IconButton>
                  <IconButton label={`Descer ${e.doc.name}`} disabled={i === entries.length - 1 || busy} onClick={() => move(i, 1)}><ArrowDown className="h-5 w-5" /></IconButton>
                  <IconButton label={`Tirar ${e.doc.name} da lista`} disabled={busy} onClick={() => remove(e.doc.id)}><X className="h-5 w-5" /></IconButton>
                </li>
              ))}
            </ol>
            <Button variant="secondary" icon={<FilePlus2 className="h-5 w-5" />} disabled={busy} onClick={() => setPicking(true)}>Adicionar mais</Button>
            {entries.length === 1 && <Notice tone="info">Adicione pelo menos mais um arquivo para juntar.</Notice>}
            {dups.length > 0 && (
              <Notice tone="warning">
                Há campos de formulário com o mesmo nome em mais de um arquivo ({dups.slice(0, 5).join(', ')}{dups.length > 5 ? '…' : ''}).
                No resultado eles ganham um número no fim (ex.: "{dups[0]}_2") para que um não apague o valor do outro.
              </Notice>
            )}
            {restricted.length > 0 && (
              <Notice tone="warning">
                {restricted.length === 1 ? `"${restricted[0].doc.name}" tem` : `${restricted.length} arquivos têm`} restrições do autor (por exemplo, não imprimir ou não copiar).
                O PDF juntado é um arquivo novo e sai sem essas restrições.
              </Notice>
            )}
            {anyLocked && <Notice tone="info">O PDF juntado é um arquivo novo e sai sem senha. Se precisar, use "Proteger com senha" depois.</Notice>}
            {error && <Notice tone="error">{error}</Notice>}
            {busy && <Working label="Juntando os arquivos…" />}
          </>
        )}
      </div>
      {entries.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg p-3 pb-[max(env(safe-area-inset-bottom),12px)] md:left-20">
          <div className="mx-auto max-w-[960px]">
            <Button block size="lg" loading={busy} disabled={!canMerge} onClick={merge} icon={<Combine className="h-5 w-5" />}>
              {entries.length < 2 ? 'Escolha 2 ou mais arquivos' : `Juntar ${entries.length} arquivos`}
            </Button>
          </div>
        </div>
      )}
      {pwEntry && (
        <PasswordDialog open name={pwEntry.doc.name} wrong={pwEntry.wrong}
          onCancel={() => setAskPw(null)}
          onSubmit={pw => { setAskPw(null); patch(pwEntry.doc.id, { state: 'loading' }); void inspect(pwEntry.doc, pwEntry.bytes, pw); }} />
      )}
    </ToolFrame>
  );
}
