/**
 * Comprimir PDF: /ferramentas/comprimir/:id?
 * Nível (leve/média/forte), tamanho antes e depois; só oferece salvar se o arquivo diminuiu.
 */
import { useState } from 'react';
import clsx from 'clsx';
import { useNavigate, useParams } from 'react-router-dom';
import { Minimize2, Save } from 'lucide-react';
import { compressPdf, type CompressLevel } from '../../core/edit';
import { fmtSize } from '../../core/files';
import { Button } from '../../ui/primitives';
import { textoDePlataforma } from '../../ui/plataforma.ts';
import DocPicker from '../ui/DocPicker';
import { Notice, PasswordDialog, ToolFrame, Working, errorText, resultName, saveResult, useSource } from '../ui/common';

const LEVELS: { id: CompressLevel; title: string; text: string }[] = [
  { id: 'low', title: 'Leve', text: 'Melhor qualidade. Só reorganiza o arquivo e reduz fotos muito grandes.' },
  { id: 'medium', title: 'Média', text: 'Equilíbrio: fotos em resolução boa para tela e impressão comum.' },
  { id: 'high', title: 'Forte', text: 'Menor arquivo. Fotos ficam mais leves e podem perder detalhes.' },
];

export default function CompressPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { src, submitPassword } = useSource(id);
  const [level, setLevel] = useState<CompressLevel>('medium');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [out, setOut] = useState<{ bytes: Uint8Array; level: CompressLevel } | null>(null);

  if (!id) {
    return (
      <ToolFrame title="Comprimir PDF">
        <DocPicker intro="Escolha o PDF que você quer deixar menor." onPick={([d]) => d && nav(`/ferramentas/comprimir/${d.id}`, { replace: true })} />
      </ToolFrame>
    );
  }

  const before = src.status === 'ready' ? src.bytes.length : 0;
  const run = async () => {
    if (src.status !== 'ready') return;
    setError(null); setOut(null); setBusy('Comprimindo… arquivos grandes podem levar um minuto.');
    try { setOut({ bytes: await compressPdf(src.bytes, level, { password: src.password }), level }); }
    catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const save = async () => {
    if (src.status !== 'ready' || !out) return;
    setBusy('Salvando…'); setError(null);
    try {
      const row = await saveResult(resultName(src.doc.name, 'comprimido'), out.bytes, src.pdf.numPages);
      nav(`/ver/${row.id}`, { replace: true });
    } catch (e) { setError(errorText(e)); setBusy(null); }
  };
  const reduced = out && out.bytes.length < before;
  const pct = out ? Math.round((1 - out.bytes.length / Math.max(1, before)) * 100) : 0;

  return (
    <ToolFrame title="Comprimir PDF">
      <div className="space-y-4 p-4">
        {(src.status === 'loading' || src.status === 'idle') && <Working label="Abrindo o PDF…" />}
        {src.status === 'error' && <>
          <Notice tone="error">{src.error}</Notice>
          <Button variant="secondary" onClick={() => nav('/ferramentas/comprimir', { replace: true })}>Escolher outro PDF</Button>
        </>}
        {src.status === 'password' && <PasswordDialog open name={src.doc.name} wrong={src.wrong} onSubmit={submitPassword} onCancel={() => nav(-1)} />}
        {src.status === 'ready' && <>
          <p className="truncate text-sm text-text-muted" title={src.doc.name}>{src.doc.name} · {fmtSize(before)}</p>
          <div role="radiogroup" aria-label="Nível de compressão" className="space-y-2">
            {LEVELS.map(l => (
              <button key={l.id} type="button" role="radio" aria-checked={level === l.id} disabled={!!busy}
                onClick={() => { setLevel(l.id); setOut(null); }}
                className={clsx('block min-h-14 w-full rounded-md border p-3 text-left', level === l.id ? 'border-accent bg-accent-soft' : 'border-border')}>
                <span className={clsx('block text-base font-semibold', level === l.id && 'text-accent')}>{l.title}</span>
                <span className="block text-sm text-text-muted">{l.text}</span>
              </button>
            ))}
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          {busy && <Working label={busy} />}
          {out && !busy && (reduced ? (
            <Notice tone="success">
              <p className="font-semibold">De {fmtSize(before)} para {fmtSize(out.bytes.length)} ({pct > 0 ? `−${pct}%` : 'um pouco menor'}).</p>
              <p className="mt-1">O original não muda: o resultado é salvo como cópia.{src.password && ' A cópia continua protegida com a mesma senha.'}</p>
            </Notice>
          ) : (
            <Notice tone="info">Este PDF já está compacto: não deu para diminuir{out.level !== 'high' ? '. Tente o nível Forte' : ''}. Nada foi salvo. Fotos muito grandes (acima de 40 megapixels) ficam como estão, para não travar {textoDePlataforma('o aparelho', 'o PC')}.</Notice>
          ))}
          {reduced && !busy
            ? <Button block size="lg" icon={<Save className="h-5 w-5" />} onClick={save}>Salvar cópia comprimida</Button>
            : <Button block size="lg" icon={<Minimize2 className="h-5 w-5" />} disabled={!!busy} onClick={run}>Comprimir</Button>}
        </>}
      </div>
    </ToolFrame>
  );
}
