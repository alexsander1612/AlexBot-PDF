/**
 * Ações em lote da seleção múltipla (D90). O nativo é do Vigia (core/files: deleteFiles, moveFiles, moveTargets,
 * shareFiles; AlertDialog nativo, só dentro da lista D23/G09, mover nunca sobrescreve). null = o usuário cancelou.
 * O banco é atualizado aqui: apagado = removeDocument; movido = rekeyDocument (favorito, rascunhos e miniatura vão junto).
 */
import { removeDocument, rekeyDocument, type DocumentRow } from '../../core/db';
import * as files from '../../core/files';
import { DOCUMENTS_PDF, matchResults, moveTargets as knownTargets, splitForNative, UNMATCHED_REASON } from './selection';
import type { MovedFile } from '../../core/files';

/** Erro com texto nosso, em pt-BR, que pode ir direto para o usuário. */
export class BulkError extends Error {}

export interface BulkResult { ok: number; failed: number; reasons: string[] }
const reasonsOf = (f: readonly { reason?: string }[]) => f.map(x => (typeof x.reason === 'string' ? x.reason.trim() : '')).filter(Boolean);

/** Tira da lista (sem apagar arquivo). */
export async function removeFromList(docs: readonly DocumentRow[]): Promise<BulkResult> {
  let ok = 0, failed = 0;
  for (const d of docs) { try { await removeDocument(d.id); ok++; } catch { failed++; } }
  return { ok, failed, reasons: failed ? ['Não deu para atualizar a lista.'] : [] };
}

/**
 * Apaga do PC os arquivos reais (confirmação nativa) e tira da lista os que já tinham sumido.
 * null = o usuário cancelou no diálogo do Android (nada muda, nem os sumidos saem).
 */
export async function deleteSelected(docs: readonly DocumentRow[]): Promise<BulkResult | null> {
  const { real, missing, memoria } = splitForNative(docs);
  let ok = 0, failed = 0;
  const reasons: string[] = memoria.length ? ['Arquivo aberto só nesta sessão do navegador.'] : [];
  failed += memoria.length;
  if (real.length) {
    const r = await files.deleteFiles(real.map(d => d.uri));
    if (r === null) return null;
    // D4: casa pelo caminho PEDIDO (requested), não só pelo canônico que o nativo devolve
    const m = matchResults(real, (r.deletedItems?.length ? r.deletedItems : r.deleted) as unknown[]);
    for (const { doc } of m.matched) { await removeDocument(doc.id).catch(() => undefined); ok++; }
    if (m.unmatched.length) { ok += m.unmatched.length; reasons.push(UNMATCHED_REASON); }   // apagado de verdade: conta e avisa
    failed += r.failed.length;
    reasons.push(...reasonsOf(r.failed));
  }
  const gone = await removeFromList(missing);
  return { ok: ok + gone.ok, failed: failed + gone.failed, reasons: [...reasons, ...gone.reasons] };
}

/** Move os arquivos reais para `dest` (confirmação nativa). Sumidos e da sessão web não se movem. */
export async function moveSelected(docs: readonly DocumentRow[], dest: string): Promise<BulkResult | null> {
  const { real, missing, memoria } = splitForNative(docs);
  const skipped = missing.length + memoria.length;
  const reasons: string[] = skipped ? ['Arquivo não encontrado no PC.'] : [];
  if (!real.length) return { ok: 0, failed: skipped, reasons };
  const r = await files.moveFiles(real.map(d => d.uri), dest);
  if (r === null) return null;
  // D4: casa pelo caminho PEDIDO (requested), não só pelo `from` canônico
  const m = matchResults(real, r.moved as (MovedFile & { requested?: string })[]);
  let ok = 0;
  for (const { doc, result } of m.matched) { await rekeyDocument(doc.id, result).catch(() => undefined); ok++; }
  const lost = m.unmatched.length;
  // o arquivo foi movido de verdade, mas a lista não achou a linha: conta como movido E avisa (nunca "Nada foi alterado")
  return { ok: ok + lost, failed: r.failed.length + skipped, reasons: [...reasons, ...(lost ? [UNMATCHED_REASON] : []), ...reasonsOf(r.failed)] };
}

/** Envia os arquivos reais pelo seletor do Android (um ou vários). */
export async function shareSelected(docs: readonly DocumentRow[]): Promise<BulkResult> {
  const { real, missing, memoria } = splitForNative(docs);
  if (real.length === 0 && memoria.length === 1 && missing.length === 0) { await files.share(memoria[0]); return { ok: 1, failed: 0, reasons: [] }; }
  if (real.length === 0) throw new BulkError(files.isAndroid
    ? 'Nenhum dos arquivos selecionados foi encontrado para enviar.'
    : 'No navegador dá para enviar um arquivo por vez. Selecione só um.');
  const r = await files.shareFiles(real.map(d => d.uri));
  const skipped = missing.length + memoria.length;
  return { ok: r.shared, failed: r.failed.length + skipped, reasons: [...(skipped ? ['Arquivo não encontrado no PC.'] : []), ...reasonsOf(r.failed)] };
}

/**
 * Destinos do "Mover para": as pastas conhecidas (lógica pura) filtradas pelo nativo (só as permitidas, canônicas),
 * com Documents/PDF primeiro; tira a pasta de onde todos os selecionados já estão.
 */
export async function moveDestinations(all: readonly DocumentRow[], selected: readonly DocumentRow[]): Promise<string[]> {
  const cands = knownTargets(all, []).filter(p => p !== DOCUMENTS_PDF);
  const r = await files.moveTargets(cands);
  const docsPdf = (r.documentsPdf || '').replace(/\/+$/, '');
  const origins = new Set(selected.map(d => d.folder.replace(/\/+$/, '')));
  const same = (p: string) => origins.size === 1 && origins.has(p);
  const list = [docsPdf, ...r.allowed.map(p => p.replace(/\/+$/, ''))].filter(Boolean);
  return [...new Set(list)].filter(p => !same(p));
}
