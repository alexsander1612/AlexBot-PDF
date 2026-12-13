/**
 * Imagens para PDF: /ferramentas/imagens
 * Escolher fotos (galeria/arquivos), reordenar, tamanho da página e margem → imagesToPdf (worker) → saveNew → /ver/:id.
 * As prévias usam object URLs, revogados ao tirar a foto da lista e ao sair da tela.
 */
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, FileImage, ImagePlus, X } from 'lucide-react';
import { imagesToPdf, type ImagesOpts } from '../../core/edit';
import { Button, EmptyState, IconButton, TextField } from '../../ui/primitives';
import { textoDePlataforma } from '../../ui/plataforma.ts';
import { Notice, ToolFrame, Working, errorText, saveResult } from '../ui/common';

type Pic = { key: string; file: File; url: string };
const SIZES: [ImagesOpts['pageSize'], string][] = [['a4', 'A4'], ['letter', 'Carta'], ['fit', 'Igual à foto']];
const MARGINS: [number, string][] = [[0, 'Sem'], [18, 'Pequena'], [36, 'Normal']];
const MAX_IMAGES = 300;
let seq = 0;

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-2">
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={clsx('min-h-12 rounded-md border px-2 text-sm font-semibold', value === v ? 'border-accent bg-accent-soft text-accent' : 'border-border text-text')}>{l}</button>
        ))}
      </div>
    </fieldset>
  );
}

export default function ImagesPage() {
  const nav = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [pics, setPics] = useState<Pic[]>([]);
  const [size, setSize] = useState<ImagesOpts['pageSize']>('a4');
  const [margin, setMargin] = useState(18);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef(new Set<string>());
  useEffect(() => () => { for (const u of urls.current) URL.revokeObjectURL(u); }, []);

  const add = (files: FileList | null) => {
    setError(null);
    const list = Array.from(files ?? []).filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name));
    const room = MAX_IMAGES - pics.length;
    if (list.length > room) setError(`Dá para usar até ${MAX_IMAGES} imagens por PDF.`);
    const next = list.slice(0, Math.max(0, room)).map(file => {
      const url = URL.createObjectURL(file); urls.current.add(url);
      return { key: `p${++seq}`, file, url };
    });
    setPics(p => [...p, ...next]);
    if (input.current) input.current.value = '';
  };
  const remove = (key: string) => setPics(p => {
    const it = p.find(x => x.key === key);
    if (it) { URL.revokeObjectURL(it.url); urls.current.delete(it.url); }
    return p.filter(x => x.key !== key);
  });
  const move = (i: number, d: -1 | 1) => setPics(p => {
    const j = i + d; if (j < 0 || j >= p.length) return p;
    const n = p.slice(); [n[i], n[j]] = [n[j], n[i]]; return n;
  });

  const create = async () => {
    setError(null); setBusy(true);
    try {
      const out = await imagesToPdf(pics.map(p => p.file), { pageSize: size, margin: size === 'fit' ? 0 : margin });
      const today = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');
      const row = await saveResult(`${name.trim() || `Imagens ${today}`}.pdf`, out, pics.length);
      nav(`/ver/${row.id}`, { replace: true });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <ToolFrame title="Imagens para PDF">
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={e => add(e.target.files)} />
      <div className="space-y-4 p-4 pb-32">
        {pics.length === 0 ? (
          <EmptyState icon={<FileImage />} title="Monte um PDF com fotos"
            text={textoDePlataforma('Escolha uma ou mais imagens (JPEG ou PNG; outros formatos são convertidos quando o aparelho permite). Cada imagem vira uma página.', 'Escolha uma ou mais imagens (JPEG ou PNG; outros formatos são convertidos quando o PC permite). Cada imagem vira uma página.')}
            action={<Button icon={<ImagePlus className="h-5 w-5" />} onClick={() => input.current?.click()}>Escolher imagens</Button>} />
        ) : <>
          <ol aria-label="Imagens, na ordem das páginas" className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            {pics.map((p, i) => (
              <li key={p.key} className="rounded-md border border-border p-1">
                <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-sm bg-surface">
                  <img src={p.url} alt={`Página ${i + 1}: ${p.file.name}`} className="max-h-full max-w-full object-contain" loading="lazy" decoding="async" />
                </div>
                <div className="flex items-center justify-between">
                  <span className="pl-1 text-xs text-text-muted" aria-hidden>{i + 1}</span>
                  <div className="flex">
                    <IconButton label={`Mover a imagem ${i + 1} para trás`} disabled={i === 0 || busy} onClick={() => move(i, -1)}><ArrowLeft className="h-5 w-5" /></IconButton>
                    <IconButton label={`Mover a imagem ${i + 1} para frente`} disabled={i === pics.length - 1 || busy} onClick={() => move(i, 1)}><ArrowRight className="h-5 w-5" /></IconButton>
                    <IconButton label={`Tirar a imagem ${i + 1}`} disabled={busy} onClick={() => remove(p.key)}><X className="h-5 w-5" /></IconButton>
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <Button variant="secondary" icon={<ImagePlus className="h-5 w-5" />} disabled={busy} onClick={() => input.current?.click()}>Adicionar mais</Button>
          <Choice label="Tamanho da página" value={size} options={SIZES} onChange={setSize} />
          {size !== 'fit' && <Choice label="Margem" value={margin} options={MARGINS} onChange={setMargin} />}
          <p className="text-sm text-text-muted">{size === 'fit' ? 'Cada página fica do tamanho da sua foto.' : 'Fotos deitadas ficam em páginas deitadas. A foto é centralizada sem cortar.'}</p>
          <TextField id="nome-pdf" label="Nome do arquivo (opcional)" placeholder="Ex.: Recibos de março" value={name} maxLength={100} onChange={e => setName(e.target.value)} />
          {error && <Notice tone="error">{error}</Notice>}
          {busy && <Working label={`Criando o PDF com ${pics.length} ${pics.length === 1 ? 'imagem' : 'imagens'}…`} />}
        </>}
        {pics.length === 0 && error && <Notice tone="error">{error}</Notice>}
      </div>
      {pics.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg p-3 pb-[max(env(safe-area-inset-bottom),12px)] md:left-20">
          <div className="mx-auto max-w-[960px]">
            <Button block size="lg" loading={busy} onClick={create} icon={<FileImage className="h-5 w-5" />}>Criar PDF ({pics.length} {pics.length === 1 ? 'página' : 'páginas'})</Button>
          </div>
        </div>
      )}
    </ToolFrame>
  );
}
