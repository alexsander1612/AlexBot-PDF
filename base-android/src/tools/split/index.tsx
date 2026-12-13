/**
 * S15 Dividir PDF: /ferramentas/dividir/:id?
 * Por intervalos ("1-3, 5, 8-") ou a cada N páginas. Cada parte vira um PDF novo (files.saveNew); no fim,
 * a lista das partes salvas, cada uma abrindo em /ver/:id. G70: se falhar no meio, mostra as partes já salvas.
 */
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { useNavigate, useParams } from 'react-router-dom';
import { FileText, Scissors } from 'lucide-react';
import type { DocumentRow } from '../../core/db';
import { splitPdf } from '../../core/edit';
import { Button, TextField } from '../../ui/primitives';
import DocPicker from '../ui/DocPicker';
import { Notice, PasswordDialog, ToolFrame, Working, errorText, resultName, saveResult, useSource } from '../ui/common';
import { everyN, parseRanges, partLabel } from './ranges';

type Mode = 'ranges' | 'every';
const MAX_PARTS = 200;

export default function SplitPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { src, submitPassword } = useSource(id);
  const [mode, setMode] = useState<Mode>('ranges');
  const [text, setText] = useState('');
  const [n, setN] = useState('1');
  const [touched, setTouched] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; phase: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ row: DocumentRow; label: string }[] | null>(null);
  /** G70: a divisão parou no meio (parte `at` de `total`); as anteriores estão em `saved` */
  const [stopped, setStopped] = useState<{ at: number; total: number; error: string } | null>(null);

  const total = src.status === 'ready' ? src.pdf.numPages : 0;
  const result = useMemo(() => {
    if (!total) return null;
    return mode === 'ranges' ? parseRanges(text, total) : everyN(Number(n), total);
  }, [mode, text, n, total]);
  const parts = result?.ok ? result.parts : [];
  const tooMany = parts.length > MAX_PARTS;

  if (!id) {
    return (
      <ToolFrame title="Dividir PDF">
        <DocPicker intro="Escolha o PDF que você quer dividir." onPick={([d]) => d && nav(`/ferramentas/dividir/${d.id}`, { replace: true })} />
      </ToolFrame>
    );
  }

  const run = async () => {
    if (src.status !== 'ready' || !result?.ok || tooMany) return;
    setError(null); setSaved(null); setStopped(null);
    // G70: separa e salva UMA parte por vez. Se algo falhar no meio, as partes já gravadas aparecem na lista (não
    // ficam "perdidas" na pasta sem o usuário saber); de quebra, só um resultado fica na memória de cada vez.
    const rows: { row: DocumentRow; label: string }[] = [];
    try {
      for (let i = 0; i < parts.length; i++) {
        setProgress({ done: i, total: parts.length, phase: 'Separando e salvando' });
        const [out] = await splitPdf(src.bytes, [parts[i]], { password: src.password });
        const label = partLabel(parts[i]);
        const row = await saveResult(resultName(src.doc.name, `${parts[i].length === 1 ? 'página' : 'páginas'} ${label}`), out, parts[i].length);
        rows.push({ row, label });
      }
      setSaved(rows);
    } catch (e) {
      if (rows.length) { setSaved(rows); setStopped({ at: rows.length + 1, total: parts.length, error: errorText(e) }); }
      else setError(errorText(e));
    } finally { setProgress(null); }
  };

  return (
    <ToolFrame title="Dividir PDF">
      <div className="space-y-4 p-4">
        {(src.status === 'loading' || src.status === 'idle') && <Working label="Abrindo o PDF…" />}
        {src.status === 'error' && <>
          <Notice tone="error">{src.error}</Notice>
          <Button variant="secondary" onClick={() => nav('/ferramentas/dividir', { replace: true })}>Escolher outro PDF</Button>
        </>}
        {src.status === 'password' && <PasswordDialog open name={src.doc.name} wrong={src.wrong} onSubmit={submitPassword} onCancel={() => nav(-1)} />}

        {src.status === 'ready' && !saved && <>
          <p className="truncate text-sm text-text-muted" title={src.doc.name}>{src.doc.name} · {total} {total === 1 ? 'página' : 'páginas'}</p>
          {total < 2 ? <Notice tone="info">Este PDF tem uma página só: não há o que dividir.</Notice> : <>
            <fieldset className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Como dividir">
              {([['ranges', 'Por intervalos'], ['every', 'A cada N páginas']] as const).map(([m, l]) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                  className={clsx('min-h-12 rounded-md border px-3 text-sm font-semibold', mode === m ? 'border-accent bg-accent-soft text-accent' : 'border-border text-text')}>{l}</button>
              ))}
            </fieldset>
            {mode === 'ranges' ? (
              <TextField id="intervalos" label="Páginas de cada parte" placeholder="Ex.: 1-3, 5, 8-" inputMode="text" autoComplete="off"
                value={text} onChange={e => setText(e.target.value)} onBlur={() => setTouched(true)}
                error={touched && text.trim() && result && !result.ok ? result.error : undefined} />
            ) : (
              <TextField id="cada-n" label="Páginas por parte" type="number" inputMode="numeric" min={1} max={total - 1}
                value={n} onChange={e => setN(e.target.value)} error={result && !result.ok ? result.error : undefined} />
            )}
            {mode === 'ranges' && <p className="text-sm text-text-muted">Separe as partes com vírgula. "8-" vai da página 8 até o fim; cada intervalo vira um arquivo.</p>}
            {parts.length > 0 && (
              <section aria-label="Partes que serão criadas" className="rounded-md border border-border">
                <h2 className="border-b border-border px-3 py-2 text-sm font-semibold">{parts.length} {parts.length === 1 ? 'arquivo' : 'arquivos'}</h2>
                <ul className="max-h-60 overflow-y-auto">
                  {parts.slice(0, 50).map((p, i) => (
                    <li key={i} className="flex justify-between px-3 py-2 text-sm">
                      <span>Parte {i + 1}</span><span className="text-text-muted">{p.length === 1 ? 'página' : 'páginas'} {partLabel(p)}</span>
                    </li>
                  ))}
                  {parts.length > 50 && <li className="px-3 py-2 text-sm text-text-muted">e mais {parts.length - 50}…</li>}
                </ul>
              </section>
            )}
            {tooMany && <Notice tone="warning">São {parts.length} arquivos: o limite é {MAX_PARTS} de uma vez. Use partes maiores.</Notice>}
            {src.password && <Notice tone="info">Cada parte continua protegida com a mesma senha.</Notice>}
            {error && <Notice tone="error">{error}</Notice>}
            {progress ? <Working label={`${progress.phase}: ${progress.done} de ${progress.total}`} value={Math.round((progress.done / Math.max(1, progress.total)) * 100)} />
              : <Button block size="lg" icon={<Scissors className="h-5 w-5" />} disabled={!parts.length || tooMany} onClick={run}>Dividir</Button>}
          </>}
        </>}

        {saved && <>
          {stopped ? (
            <Notice tone="warning">
              <p className="font-semibold">A divisão parou na parte {stopped.at} de {stopped.total}.</p>
              <p className="mt-1">{stopped.error}</p>
              <p className="mt-1">{saved.length === 1 ? 'A parte abaixo já foi salva' : `As ${saved.length} partes abaixo já foram salvas`} na pasta de PDFs do app. As outras não foram criadas.</p>
            </Notice>
          ) : <Notice tone="success">{saved.length} {saved.length === 1 ? 'arquivo criado' : 'arquivos criados'} na pasta de PDFs do app.</Notice>}
          <ul className="divide-y divide-border rounded-md border border-border">
            {saved.map(({ row, label }) => (
              <li key={row.id}>
                <button type="button" onClick={() => nav(`/ver/${row.id}`)} className="flex min-h-14 w-full items-center gap-3 px-3 text-left active:bg-surface">
                  <FileText className="h-5 w-5 shrink-0 text-text-muted" aria-hidden />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{row.name}</span><span className="text-xs text-text-muted">páginas {label}</span></span>
                  <span className="text-sm font-semibold text-accent">Abrir</span>
                </button>
              </li>
            ))}
          </ul>
          <Button variant="secondary" onClick={() => nav(`/ver/${saved[0].row.id}`, { replace: true })}>Abrir a primeira parte</Button>
        </>}
      </div>
    </ToolFrame>
  );
}
