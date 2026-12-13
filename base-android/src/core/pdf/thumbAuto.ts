/**
 * Miniaturas automáticas no app (F1): liga o motor puro (./thumbQueue.ts) ao banco (tabela thumbs, desde a v3, e
 * thumbState), ao ajuste thumbsAuto, à leitura de arquivos (core/files, com o teto do G13) e a um pdf.js isolado.
 * API para as telas (Início, Arquivos, folha de pré-visualização):
 *   pedirMiniatura(docId, { signal })     → { tipo: 'ok', url } | 'senha' | 'grande' | 'falhou' | 'desligado'
 *   previaPaginas(docId, { pages, width, signal }) → { tipo: 'ok', urls } | 'senha' | 'grande' | 'falhou'
 *   cancelarMiniaturas()
 *   miniaturasPausadas() / retomarMiniaturas()  (S-B3b: depois de uma queda, 'pausado' até o usuário retomar)
 * Cancelar (signal) rejeita com AbortError (use isAbort para ignorar).
 */
import { db, setThumbUrl } from '../db';
import { getSetting } from '../settings';
import { arquivoDisponivel, readBytes } from '../files';
import { NeedPasswordError, openIsolated } from './engine';
import { renderThumb } from './thumbs';
import { createThumbEngine, type BreakerRecord, type ThumbDeps } from './thumbQueue';

/** S-B3b: registro das quedas, só neste PC (nenhum dado pessoal: contagem e instante). */
const BREAKER_KEY = 'leitorpdf.miniaturas.quedas';
const breaker = {
  read(): BreakerRecord | null {
    const v = JSON.parse(localStorage.getItem(BREAKER_KEY) ?? 'null') as BreakerRecord | null;
    return v && Number.isFinite(v.n) && Number.isFinite(v.at) ? { n: v.n, at: v.at } : null;
  },
  write(r: BreakerRecord) { localStorage.setItem(BREAKER_KEY, JSON.stringify({ n: r.n, at: r.at })); },
};

export { isAbort, THUMB_MAX_BYTES, THUMB_TIMEOUT_MS, THUMB_WIDTH, PREVIEW_PAGES, PREVIEW_WIDTH } from './thumbQueue';
export type { ThumbResult, PreviewResult, ThumbState, RetomarResult } from './thumbQueue';
export { RETOMAR_MOTIVO } from './thumbQueue';

/** Abre isolado, desenha as primeiras páginas e destrói tudo (também no abort/tempo-limite). */
async function renderIsolated(bytes: Uint8Array, width: number, pages: number, signal: AbortSignal): Promise<string[] | 'senha'> {
  const h = await openIsolated(bytes);
  const kill = () => { void h.destroy(); };
  signal.addEventListener('abort', kill, { once: true });
  try {
    let pdf;
    try { pdf = await h.promise; } catch (e) { if (e instanceof NeedPasswordError) return 'senha'; throw e; }
    const out: string[] = [];
    for (let i = 0; i < Math.min(pages, pdf.numPages); i++) {
      if (signal.aborted) throw new DOMException('cancelado', 'AbortError');
      out.push(await renderThumb(pdf, i, width, 0.72, signal));
    }
    return out;
  } finally {
    signal.removeEventListener('abort', kill);
    await h.destroy();
  }
}

const deps: ThumbDeps = {
  // I-1 (v3): a miniatura mora na tabela `thumbs`; o motor continua vendo `thumbDataUrl` como antes
  getDoc: async id => {
    const [d, t] = await Promise.all([db.documents.get(id), db.thumbs.get(id)]);
    // arquivo escolhido que não está mais na memória (o app reiniciou) = não encontrado, mesmo com 'falhou' antigo gravado
    return d ? { id: d.id, uri: d.uri, sizeBytes: d.sizeBytes, missing: d.missing || !arquivoDisponivel(d.uri), thumbState: d.thumbState, thumbDataUrl: t?.url } : undefined;
  },
  update: (id, patch) => db.transaction('rw', db.documents, db.thumbs, async () => {
    if ('thumbDataUrl' in patch) await setThumbUrl(id, patch.thumbDataUrl);
    if ('thumbState' in patch) await db.documents.update(id, { thumbState: patch.thumbState });
  }),
  interrupted: async () => (await db.documents.filter(d => d.thumbState === 'tentando').primaryKeys()) as string[],
  enabled: async () => { try { return (await getSetting('thumbsAuto')) !== false; } catch { return true; } },
  readBytes: (uri, o) => readBytes(uri, o),   // S-B10: teto de 50 MB no tamanho real e leitura cancelável
  render: renderIsolated,
  breaker,
};

const engine = createThumbEngine(deps);
export const pedirMiniatura = engine.pedirMiniatura;
export const previaPaginas = engine.previaPaginas;
export const cancelarMiniaturas = engine.cancelarMiniaturas;
export const miniaturasPausadas = engine.miniaturasPausadas;
export const retomarMiniaturas = engine.retomarMiniaturas;
