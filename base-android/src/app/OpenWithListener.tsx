/**
 * Ouve PDFs recebidos de outros apps ("Abrir com" / "Compartilhar"): registra na lista
 * (pasta "Recebidos") e abre no visualizador. Deve ficar montado dentro do Router.
 * O ouvinte nativo é registrado uma vez só (o evento fica retido até alguém ouvir).
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db, idFor, DocumentRow } from '../core/db';
import { onReceived, onReceiveFailed, ReceivedFile } from '../core/files/inbox';
import { markMissingReceived } from '../core/files';
import { iniciarAbrirComPc } from '../desktop/abrirComPc';

type Nav = (to: string) => void;
let current: { nav: Nav; fail: (m: string) => void } | null = null;
let started = false;
const pending: ReceivedFile[] = [];
const pendingErrors: string[] = [];

async function handle(f: ReceivedFile, nav: Nav) {
  const id = idFor(f.path);
  const old = await db.documents.get(id);
  const row: DocumentRow = {
    ...(old ?? { favorite: 0 as const, tags: [] }),
    id, uri: f.path, name: f.displayName, folder: 'Recebidos', sizeBytes: f.size, modifiedAt: f.mtime,
    lastOpenedAt: Date.now(), source: 'openWith', missing: false,
  };
  await db.documents.put(row);
  nav(`/ver/${id}`);
}

function start() {
  if (started) return;
  started = true;
  void onReceived(f => {
    if (current) void handle(f, current.nav).catch(e => current?.fail(String(e?.message ?? e)));
    else pending.push(f);
  });
  void onReceiveFailed(m => { if (current) current.fail(m); else pendingErrors.push(m); });
  // D47: recebidos cujo arquivo sumiu aparecem como "não encontrado". Espera a tela abrir e a limpeza nativa da abertura.
  setTimeout(() => { void markMissingReceived().catch(() => undefined); }, 3000);
}

export default function OpenWithListener() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const navRef = useRef(navigate);
  navRef.current = navigate;

  useEffect(() => {
    const me = { nav: (to: string) => navRef.current(to), fail: (m: string) => setError(m) };
    current = me;
    start();
    while (pending.length) void handle(pending.shift()!, me.nav).catch(e => me.fail(String(e?.message ?? e)));
    if (pendingErrors.length) setError(pendingErrors.splice(0).pop()!);
    // PDF PC (Electron): "Abrir com" e arquivos iniciais pela ponte do Windows. No Android e no navegador não faz nada.
    const pararAbrirComPc = iniciarAbrirComPc(me.nav);
    return () => { if (current === me) current = null; pararAbrirComPc(); };
  }, []);

  if (!error) return null;
  return (
    <div role="alert" className="fixed inset-x-0 bottom-0 z-50 p-4 pb-[calc(env(safe-area-inset-bottom)+16px)]">
      <div className="mx-auto flex max-w-md items-start gap-3 rounded-lg bg-surface p-4 text-sm text-text shadow-pop border border-border">
        <p className="flex-1"><strong className="text-danger">Não deu para abrir o PDF.</strong> {error}</p>
        <button type="button" className="min-h-tap px-2 font-semibold text-accent" onClick={() => setError(null)}>OK</button>
      </div>
    </div>
  );
}
