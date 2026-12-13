/**
 * Peças comuns das páginas de ferramenta (WP4): moldura com AppBar, diálogo de senha, avisos de estado,
 * carregamento do documento de origem (bytes + pdf.js, com senha) e gravação do resultado.
 * Nada aqui importa o pdf-lib: o processamento pesado fica no worker (core/edit/index.ts).
 */
import clsx from 'clsx';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { AppBar } from '../../ui/chrome';
import { Button, Dialog, IconButton, ProgressBar, TextField } from '../../ui/primitives';
import { db, DocumentRow } from '../../core/db';
import { readBytes, saveNew } from '../../core/files';
import { loadPdf, NeedPasswordError, type PDFDocumentProxy } from '../../core/pdf/engine';

/* ---------- moldura ---------- */
export function ToolFrame({ title, children, actions, onBack }: { title: ReactNode; children: ReactNode; actions?: ReactNode; onBack?: () => void }) {
  const nav = useNavigate();
  const back = onBack ?? (() => (window.history.length > 1 ? nav(-1) : nav('/ferramentas')));
  return (
    // Sem fundo próprio: o fundo do app (body::before) aparece atrás do conteúdo, como nas abas.
    <div className="min-h-full">
      <AppBar title={title} actions={actions}
        leading={<IconButton label="Voltar" onClick={back}><ArrowLeft className="h-5 w-5" /></IconButton>} />
      <div className="mx-auto w-full max-w-[960px]">{children}</div>
    </div>
  );
}

/* ---------- estados ---------- */
export function Notice({ tone, children }: { tone: 'error' | 'success' | 'warning' | 'info'; children: ReactNode }) {
  const Icon = tone === 'success' ? CheckCircle2 : AlertTriangle;
  return (
    <div role={tone === 'error' ? 'alert' : 'status'}
      className={clsx('flex gap-3 rounded-md border p-3 text-sm',
        tone === 'error' && 'border-danger bg-danger/10 text-text',
        tone === 'success' && 'border-success bg-success/10 text-text',
        tone === 'warning' && 'border-warning bg-warning/10 text-text',
        tone === 'info' && 'border-border bg-surface text-text')}>
      {tone !== 'info' && <Icon className={clsx('mt-0.5 h-5 w-5 shrink-0', tone === 'error' ? 'text-danger' : tone === 'success' ? 'text-success' : 'text-warning')} aria-hidden />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Working({ label, value }: { label: string; value?: number }) {
  return <div className="py-2" aria-live="polite"><ProgressBar label={label} value={value} /></div>;
}

/* ---------- senha ---------- */
export function PasswordField({ label, value, onChange, error, autoFocus, id, autoComplete = 'off' }: {
  label: string; value: string; onChange: (v: string) => void; error?: string; autoFocus?: boolean; id: string; autoComplete?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <TextField id={id} label={label} type={show ? 'text' : 'password'} value={value} error={error} autoFocus={autoFocus}
        autoComplete={autoComplete} autoCapitalize="off" autoCorrect="off" spellCheck={false}
        onChange={e => onChange(e.target.value)} className="[&_input]:pr-12" />
      <IconButton type="button" label={show ? 'Esconder senha' : 'Mostrar senha'} onClick={() => setShow(s => !s)}
        className="absolute right-0 top-6">{show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}</IconButton>
    </div>
  );
}

export function PasswordDialog({ open, name, wrong, onSubmit, onCancel }: { open: boolean; name: string; wrong?: boolean; onSubmit: (pw: string) => void; onCancel: () => void }) {
  const [pw, setPw] = useState('');
  useEffect(() => { if (open) setPw(''); }, [open, wrong]);
  return (
    <Dialog open={open} onClose={onCancel} title="PDF protegido"
      actions={<>
        <Button variant="ghost" onClick={onCancel}>Cancelar</Button>
        <Button onClick={() => pw && onSubmit(pw)} disabled={!pw}>Abrir</Button>
      </>}>
      <form onSubmit={e => { e.preventDefault(); if (pw) onSubmit(pw); }} className="space-y-3">
        <p className="break-words">Digite a senha de "{name}". Ela fica só na memória enquanto a ferramenta estiver aberta.</p>
        <PasswordField id="senha-origem" label="Senha" value={pw} onChange={setPw} autoFocus error={wrong ? 'Senha incorreta. Tente de novo.' : undefined} />
      </form>
    </Dialog>
  );
}

/* ---------- documento de origem ---------- */
export type Source =
  | { status: 'idle' | 'loading' }
  | { status: 'password'; doc: DocumentRow; wrong: boolean }
  | { status: 'error'; error: string; doc?: DocumentRow }
  | { status: 'ready'; doc: DocumentRow; bytes: Uint8Array; pdf: PDFDocumentProxy; password?: string };

/** Lê o documento (`id` do Dexie), abre no pdf.js e pede a senha se preciso. Libera o pdf.js ao trocar ou sair. */
export function useSource(id: string | undefined) {
  const [src, setSrc] = useState<Source>({ status: id ? 'loading' : 'idle' });
  const bytesRef = useRef<{ doc: DocumentRow; bytes: Uint8Array } | null>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);

  const tryOpen = useCallback(async (doc: DocumentRow, bytes: Uint8Array, password?: string) => {
    try {
      const pdf = await loadPdf(bytes, password);
      pdfRef.current?.destroy(); pdfRef.current = pdf;
      setSrc({ status: 'ready', doc, bytes, pdf, password });
    } catch (e) {
      if (e instanceof NeedPasswordError) setSrc({ status: 'password', doc, wrong: e.wrong });
      else setSrc({ status: 'error', doc, error: (e as Error)?.message || 'Não foi possível abrir o PDF.' });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    bytesRef.current = null;
    if (!id) { setSrc({ status: 'idle' }); return; }
    setSrc({ status: 'loading' });
    (async () => {
      const doc = await db.documents.get(id);
      if (!alive) return;
      if (!doc) { setSrc({ status: 'error', error: 'Documento não encontrado na sua lista.' }); return; }
      try {
        const bytes = await readBytes(doc.uri);
        if (!alive) return;
        bytesRef.current = { doc, bytes };
        await tryOpen(doc, bytes);
      } catch (e) { if (alive) setSrc({ status: 'error', doc, error: (e as Error)?.message || 'Não foi possível ler o arquivo.' }); }
    })();
    return () => { alive = false; };
  }, [id, tryOpen]);

  useEffect(() => () => { pdfRef.current?.destroy(); pdfRef.current = null; }, []);

  const submitPassword = useCallback((pw: string) => {
    const b = bytesRef.current; if (!b) return;
    setSrc({ status: 'loading' });
    void tryOpen(b.doc, b.bytes, pw);
  }, [tryOpen]);

  return { src, submitPassword };
}

/* ---------- resultado ---------- */
export const baseName = (name: string) => name.replace(/\.pdf$/i, '').trim() || 'Documento';
export const resultName = (name: string, suffix: string) => `${baseName(name)} (${suffix}).pdf`;

/** Grava em Documents/PDF/ (Android) ou baixa (web) e devolve a linha nova do Dexie. */
export async function saveResult(name: string, bytes: Uint8Array, pages?: number): Promise<DocumentRow> {
  const row = await saveNew(name, bytes);
  if (pages) await db.documents.update(row.id, { pages });
  return row;
}

export function errorText(e: unknown): string {
  const m = (e as Error)?.message;
  return m || 'Algo deu errado. Tente de novo.';
}
