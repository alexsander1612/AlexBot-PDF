/** Licenças de código aberto. Lista gerada por scripts/licenses.mjs (src/settings/licenses.json), mostrada como texto puro. */
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Search, AlertTriangle } from 'lucide-react';
import { EmptyState, TextField } from '../ui/primitives';

interface Item { name: string; version: string; license: string; direct: boolean; source: string; note?: string; text: string }
interface Data { generated: string; items: Item[]; texts: Record<string, string> }

const fold = (s: string) => s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '');

export default function LicensesView() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => {
    let alive = true;
    import('./licenses.json').then(m => alive && setData(m.default as Data)).catch(() => alive && setError(true));
    return () => { alive = false; };
  }, []);

  const groups = useMemo(() => {
    if (!data) return null;
    const f = fold(q.trim());
    const l = data.items.filter(i => !f || fold(`${i.name} ${i.license}`).includes(f));
    return [
      { title: 'Usados diretamente pelo app', items: l.filter(i => i.direct) },
      { title: 'Usados por essas bibliotecas', items: l.filter(i => !i.direct) },
    ].filter(g => g.items.length);
  }, [data, q]);

  if (error) return <EmptyState icon={<AlertTriangle />} title="Não deu para carregar as licenças" text="Feche e abra esta tela de novo." />;
  if (!data || !groups) return <div className="space-y-2 p-4" role="status"><span className="sr-only">Carregando licenças</span>{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-14 rounded-md bg-surface-2 motion-safe:animate-pulse" />)}</div>;

  return (
    <div className="pb-8">
      <p className="px-4 pt-4 text-sm text-text-muted">
        Este app é feito com software livre. Agradecemos aos autores dos projetos abaixo. Clique em um item para ler a licença completa.
      </p>
      <div className="px-4 pt-3"><TextField placeholder="Filtrar por nome ou licença" aria-label="Filtrar licenças" value={q} onChange={e => setQ(e.target.value)}
        leading={<Search className="h-5 w-5 text-text-muted" aria-hidden />} /></div>
      {groups.length === 0 && <EmptyState icon={<Search />} title="Nada encontrado" text={`Nenhum item para "${q}".`} />}
      {groups.map(g => (
        <section key={g.title} className="pt-4">
          <h2 className="px-4 pb-1 text-sm font-semibold text-accent">{g.title} ({g.items.length})</h2>
          <ul className="divide-y divide-border border-y border-border md:mx-4 md:rounded-lg md:border">
            {g.items.map(i => (
              <li key={`${i.name}@${i.version}`}>
                <details className="group">
                  <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 px-4 py-2 active:bg-surface [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base">{i.name}</span>
                      <span className="block truncate text-xs text-text-muted">versão {i.version}{i.note ? ` · ${i.note}` : ''}</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">{i.license}</span>
                    <ChevronDown className="h-5 w-5 shrink-0 text-text-muted transition-transform duration-fast group-open:rotate-180" aria-hidden />
                  </summary>
                  <pre className="mx-4 mb-4 max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface p-3 font-mono text-xs text-text">
                    {data.texts[i.text] ?? 'Texto da licença indisponível.'}
                  </pre>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="px-4 pt-4 text-xs text-text-muted">Lista gerada em {data.generated.split('-').reverse().join('/')}.</p>
    </div>
  );
}
