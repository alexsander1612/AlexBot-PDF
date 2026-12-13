/**
 * Seleção múltipla em Início, Arquivos e Favoritos (D90, padrão Google Files, D45). Lógica pura, testada no node.
 * Toque longo entra no modo com o item; no modo, toque marca/desmarca; voltar ou X sai. Sem itens marcados, o modo
 * continua até o usuário sair (como no Files) — exceto quando a lista some (prune deixa vazio e sai).
 */
export interface Selection { active: boolean; ids: ReadonlySet<string> }

export const EMPTY_SELECTION: Selection = Object.freeze({ active: false, ids: new Set<string>() });

export const enterSelection = (id: string): Selection => ({ active: true, ids: new Set([id]) });

export function toggleSelected(s: Selection, id: string): Selection {
  const ids = new Set(s.ids);
  if (ids.has(id)) ids.delete(id); else ids.add(id);
  return { active: true, ids };
}

/** "Selecionar tudo": se tudo já está marcado, desmarca tudo (o mesmo botão alterna). */
export function selectAll(s: Selection, visible: readonly string[]): Selection {
  const all = visible.length > 0 && visible.every(id => s.ids.has(id));
  return { active: true, ids: all ? new Set() : new Set(visible) };
}

export const allSelected = (s: Selection, visible: readonly string[]) => visible.length > 0 && visible.every(id => s.ids.has(id));

/** Tira da seleção o que não está mais na lista (apagado, movido, filtro). Lista vazia = sai do modo. */
export function pruneSelection(s: Selection, existing: readonly string[]): Selection {
  if (!s.active) return s;
  if (existing.length === 0) return EMPTY_SELECTION;
  const keep = new Set(existing);
  const ids = new Set([...s.ids].filter(id => keep.has(id)));
  return ids.size === s.ids.size ? s : { active: true, ids };
}

export const countLabel = (n: number) => (n === 1 ? '1 selecionado' : `${n.toLocaleString('pt-BR')} selecionados`);

export interface BulkDoc { id: string; uri: string; folder: string; missing?: boolean }

/**
 * Separa o que o nativo pode receber: arquivos reais (caminho absoluto, não sumidos) × sumidos (só saem da lista) ×
 * arquivos da sessão web (mem:, sem nativo).
 */
export function splitForNative<T extends BulkDoc>(docs: readonly T[]): { real: T[]; missing: T[]; memoria: T[] } {
  const real: T[] = [], missing: T[] = [], memoria: T[] = [];
  for (const d of docs) {
    if (d.uri.startsWith('mem:')) memoria.push(d);
    else if (d.missing) missing.push(d);
    else if (d.uri.startsWith('/')) real.push(d);
    else memoria.push(d);
  }
  return { real, missing, memoria };
}

export const DOCUMENTS_PDF = '/storage/emulated/0/Documents/PDF';

/**
 * Destinos do "Mover para pasta": Documents/PDF primeiro, depois as pastas conhecidas (de arquivos reais da lista),
 * sem repetir, em ordem alfabética, tirando as pastas de onde TODOS os selecionados já estão (mover para o mesmo lugar).
 */
export function moveTargets(docs: readonly BulkDoc[], selected: readonly BulkDoc[]): string[] {
  const norm = (p: string) => p.replace(/\/+$/, '');
  const known = new Set<string>();
  for (const d of docs) if (!d.missing && d.uri.startsWith('/') && d.folder.startsWith('/')) known.add(norm(d.folder));
  known.delete(DOCUMENTS_PDF);
  const origins = new Set(selected.map(d => norm(d.folder)));
  const same = (p: string) => origins.size === 1 && origins.has(p);
  const list = [DOCUMENTS_PDF, ...[...known].sort((a, b) => a.localeCompare(b, 'pt-BR'))];
  return list.filter(p => !same(p));
}

/** Texto do resultado de uma ação em lote (toast). */
export function bulkResultText(kind: 'apagar' | 'mover' | 'remover', ok: number, failed: number): string {
  const verbo = kind === 'apagar' ? ['apagado', 'apagados'] : kind === 'mover' ? ['movido', 'movidos'] : ['tirado da lista', 'tirados da lista'];
  const base = ok === 0 ? '' : `${ok === 1 ? '1 arquivo' : `${ok.toLocaleString('pt-BR')} arquivos`} ${ok === 1 ? verbo[0] : verbo[1]}`;
  const erro = failed === 0 ? '' : `${failed === 1 ? '1 não deu' : `${failed.toLocaleString('pt-BR')} não deram`} certo`;
  if (!base && !erro) return 'Nada foi alterado.';
  return [base, erro].filter(Boolean).join('; ') + '.';
}

/**
 * Texto do toast quando a ação deu certo só em parte (code 'PARTIAL'): quantos deram certo, quantos não e o motivo
 * (até 2 motivos diferentes, em pt-BR, vindos do nativo).
 */
export function partialText(kind: 'apagar' | 'mover' | 'remover' | 'enviar', ok: number, failed: number, reasons: readonly string[]): string {
  const base = kind === 'enviar'
    ? [ok ? `${ok === 1 ? '1 arquivo enviado' : `${ok.toLocaleString('pt-BR')} arquivos enviados`}` : '', failed ? `${failed === 1 ? '1 não deu' : `${failed.toLocaleString('pt-BR')} não deram`} certo` : ''].filter(Boolean).join('; ') + '.'
    : bulkResultText(kind, ok, failed);
  const uniq = [...new Set(reasons.map(r => r.trim()).filter(Boolean))].slice(0, 2);
  if (!uniq.length) return base;
  const txt = uniq.map(r => r.replace(/[.\s]+$/, '')).join('; ');
  return failed ? `${base} Motivo: ${txt}.` : `${base} Atenção: ${txt}.`;   // D4: deu certo, mas a lista não acompanhou
}

/* ---------- D4 (Otto): casar o resultado do nativo com a lista ---------- */

/** Formas do mesmo armazenamento interno que o Android aceita (o nativo devolve a canônica). */
export function canonicalPath(p: string): string {
  return p.replace(/\/+$/, '').replace(/^\/sdcard(?=\/|$)/, '/storage/emulated/0').replace(/^\/storage\/self\/primary(?=\/|$)/, '/storage/emulated/0')
    .replace(/^\/mnt\/user\/0\/primary(?=\/|$)/, '/storage/emulated/0').replace(/\/{2,}/g, '/');
}

/** Caminho pedido e caminho final de um item do resultado (aceita o formato antigo: só a string do caminho). */
function keysOf(r: unknown): { requested?: string; path?: string } {
  if (typeof r === 'string') return { path: r };
  const o = r as { requested?: unknown; from?: unknown; path?: unknown } | null;
  return {
    requested: typeof o?.requested === 'string' ? o.requested : undefined,
    path: typeof o?.from === 'string' ? o.from : typeof o?.path === 'string' ? o.path : undefined,
  };
}

/**
 * Casa cada item devolvido pelo nativo com o documento que foi PEDIDO: primeiro pelo `requested` (D4), depois pelo
 * caminho exato, depois pela forma canônica. O que não casar volta em `unmatched` (a tela avisa para atualizar a
 * lista; nunca diz "Nada foi alterado" se o nativo mexeu em algo).
 */
export function matchResults<D extends { uri: string }, R>(docs: readonly D[], results: readonly R[]): { matched: { doc: D; result: R }[]; unmatched: R[] } {
  const exact = new Map(docs.map(d => [d.uri, d]));
  const canon = new Map(docs.map(d => [canonicalPath(d.uri), d]));
  const used = new Set<D>();
  const matched: { doc: D; result: R }[] = [];
  const unmatched: R[] = [];
  for (const r of results) {
    const k = keysOf(r);
    const cands = [k.requested && exact.get(k.requested), k.path && exact.get(k.path),
      k.requested && canon.get(canonicalPath(k.requested)), k.path && canon.get(canonicalPath(k.path))];
    const d = cands.find((x): x is D => !!x && !used.has(x));
    if (d) { used.add(d); matched.push({ doc: d, result: r }); } else unmatched.push(r);
  }
  return { matched, unmatched };
}

export const UNMATCHED_REASON = 'A lista não acompanhou a mudança de alguns arquivos: clique em Procurar de novo, na aba Arquivos';

