// Esquema local (Dexie/IndexedDB). Fonte: replica/architecture.md
import Dexie, { type Table } from 'dexie';

export interface DocumentRow {
  id: string;            // idFor(uri): SHA-256 do caminho, 32 hex (D28)
  uri: string;           // caminho absoluto (Android/desktop), content:// ou bookmark (iOS/web)
  name: string;
  folder: string;
  sizeBytes: number;
  modifiedAt: number;    // epoch ms UTC
  lastOpenedAt?: number;
  favorite: 0 | 1;       // número para poder indexar
  tags: string[];
  pages?: number;
  lastPage?: number;
  lastZoom?: number;
  viewMode?: 'continuous' | 'single' | 'reading';
  /**
   * SÓ PARA LER BANCOS ANTIGOS (v1/v2). Desde a v3 (I-1 do Otto) a miniatura fica na tabela `thumbs`, para a lista
   * (useLiveQuery de documents) não reler dezenas de KB por arquivo a cada gravação. Use getThumbUrl/setThumbUrl.
   * @deprecated
   */
  thumbDataUrl?: never;
  /** Miniatura automática (F1, Lia): 'tentando' é gravado ANTES de tentar; se o app cair, fica e o item não é tentado de novo. */
  thumbState?: 'tentando' | 'falhou' | 'senha' | 'grande';
  contentHash?: string;
  source: 'scan' | 'picker' | 'openWith' | 'created';
  missing: boolean;
}
export interface DraftRow { id: string; documentId: string; updatedAt: number; ops: unknown[] }
export interface SignatureRow { id: string; kind: 'signature' | 'initials'; createdAt: number; paths: number[][][]; png: string }
export interface ScanRunRow { id: string; startedAt: number; finishedAt?: number; found: number; rootsScanned: string[]; durationMs?: number }
export interface RootRow { id: string; path: string; kind: 'device' | 'picked' | 'ignored'; handle?: unknown }
export interface SettingRow { key: string; value: unknown }
/** Miniatura da 1ª página (v3): id = id do documento; url = data:image/... */
export interface ThumbRow { id: string; url: string }

export class AppDB extends Dexie {
  documents!: Table<DocumentRow, string>;
  drafts!: Table<DraftRow, string>;
  signatures!: Table<SignatureRow, string>;
  scanRuns!: Table<ScanRunRow, string>;
  roots!: Table<RootRow, string>;
  settings!: Table<SettingRow, string>;
  thumbs!: Table<ThumbRow, string>;
  constructor() {
    super('pdfapp');
    const schema = {
      documents: 'id, &uri, name, folder, sizeBytes, modifiedAt, lastOpenedAt, favorite, *tags',
      drafts: 'id, documentId, updatedAt',
      signatures: 'id, kind, createdAt',
      scanRuns: 'id, startedAt',
      roots: 'id, &path, kind',
      settings: 'key',
    };
    this.version(1).stores(schema);
    // v2 (D28/G26): ids passam de FNV-32 para SHA-256. Mesmo esquema; só regrava as chaves. Tudo numa transação:
    // se algo falhar, o Dexie aborta e os dados da v1 ficam como estavam.
    this.version(2).stores(schema).upgrade(tx => upgradeV2(tx));
    // v3 (I-1): miniaturas saem de documents para a tabela própria `thumbs` (migração preserva todas)
    this.version(3).stores({ ...schema, thumbs: 'id' }).upgrade(tx => upgradeV3(tx as unknown as UpgradeTx3));
  }
}

/** Parte da transação de upgrade que a v2 usa (o Dexie passa a Transaction; os testes passam um falso). */
export interface UpgradeTx {
  table(name: 'documents' | 'drafts'): { toArray(): Promise<unknown[]>; clear(): Promise<unknown>; bulkAdd(rows: unknown[]): Promise<unknown> };
}

/** Parte da transação que a v3 usa. */
export interface UpgradeTx3 {
  table(name: 'documents' | 'thumbs'): { toArray(): Promise<unknown[]>; bulkPut(rows: unknown[]): Promise<unknown> };
}

/**
 * Migração pura da v3 (I-1): tira `thumbDataUrl` das linhas de documents e devolve as linhas da tabela `thumbs`.
 * Só leva data URL de imagem (o resto é descartado). Idempotente: sem thumbDataUrl, `changed` é false.
 */
export function splitThumbsV3(docs: readonly Record<string, unknown>[]): { documents: Record<string, unknown>[]; thumbs: ThumbRow[]; changed: boolean } {
  const thumbs: ThumbRow[] = [];
  let changed = false;
  const documents = docs.map(d => {
    if (!d || !('thumbDataUrl' in d)) return d;
    changed = true;
    const { thumbDataUrl, ...rest } = d;
    if (typeof d.id === 'string' && typeof thumbDataUrl === 'string' && thumbDataUrl.startsWith('data:image/')) thumbs.push({ id: d.id, url: thumbDataUrl });
    return rest;
  });
  return { documents, thumbs, changed };
}

/** Upgrade v2 → v3: grava as miniaturas na tabela nova e regrava os documentos sem o campo. */
export async function upgradeV3(tx: UpgradeTx3): Promise<void> {
  const docs = await tx.table('documents').toArray() as Record<string, unknown>[];
  const r = splitThumbsV3(docs);
  if (!r.changed) return;
  if (r.thumbs.length) await tx.table('thumbs').bulkPut(r.thumbs);
  await tx.table('documents').bulkPut(r.documents);
}

/** Miniatura guardada do documento (ou undefined). */
export async function getThumbUrl(id: string): Promise<string | undefined> {
  return (await db.thumbs.get(id))?.url;
}
/** Grava (url) ou apaga (undefined) a miniatura do documento. */
export async function setThumbUrl(id: string, url: string | undefined): Promise<void> {
  if (url === undefined) await db.thumbs.delete(id);
  else await db.thumbs.put({ id, url });
}

/** O mínimo do banco que removeDocumentIn usa (o Dexie real ou um falso nos testes). */
export interface RemoveDb {
  documents: { get(id: string): Promise<unknown>; delete(id: string): Promise<unknown> };
  thumbs: { delete(id: string): Promise<unknown> };
  drafts: { delete(id: string): Promise<unknown>; where(i: 'documentId'): { equals(v: string): { delete(): Promise<unknown> } } };
  transaction<T>(mode: 'rw', a: unknown, b: unknown, c: unknown, fn: () => Promise<T>): Promise<T>;
}

/** Apaga, numa transação de `d`, a linha do documento, a miniatura e os rascunhos dele. */
export async function removeDocumentIn(d: RemoveDb, id: string): Promise<boolean> {
  return d.transaction('rw', d.documents, d.thumbs, d.drafts, async () => {
    const existed = (await d.documents.get(id)) !== undefined;
    await d.drafts.where('documentId').equals(id).delete();
    await d.drafts.delete(id);
    await d.thumbs.delete(id);
    await d.documents.delete(id);
    return existed;
  });
}

/**
 * R-1 (Otto): ÚNICA forma de tirar um documento da lista. Apaga, numa transação, a linha do documento, a miniatura
 * (tabela thumbs, imagem da 1ª página) e os rascunhos dele — nada fica órfão no banco. Devolve se a linha existia.
 */
export function removeDocument(id: string): Promise<boolean> {
  return removeDocumentIn(db as unknown as RemoveDb, id);
}

/** Arquivo movido pelo nativo (D90): caminho final e dados novos. */
export interface MovedFile { to: string; name: string; folder: string; size: number; mtime: number }

/**
 * Linha nova de um documento movido (pura): id = idFor(caminho novo); favorito, tags, página, zoom, modo, estado da
 * miniatura e origem vão junto; "sumido" sai. O arquivo é o mesmo, só mudou de lugar.
 */
export function movedRow(old: DocumentRow, m: MovedFile): DocumentRow {
  return { ...old, id: idFor(m.to), uri: m.to, name: m.name, folder: m.folder, sizeBytes: m.size, modifiedAt: m.mtime, missing: false };
}

/** Atualiza o banco depois de mover (D90): linha nova, miniatura e rascunhos levados para o id novo, linha velha apagada. */
export async function rekeyDocument(oldId: string, m: MovedFile): Promise<string | null> {
  return db.transaction('rw', db.documents, db.thumbs, db.drafts, async () => {
    const old = await db.documents.get(oldId);
    if (!old) return null;
    const row = movedRow(old, m);
    if (row.id === oldId) { await db.documents.put(row); return row.id; }
    const thumb = await db.thumbs.get(oldId);
    const drafts = await db.drafts.where('documentId').equals(oldId).toArray();
    await db.documents.put(row);
    if (thumb) await db.thumbs.put({ id: row.id, url: thumb.url });
    for (const d of drafts) {
      await db.drafts.delete(d.id);
      await db.drafts.put({ ...d, id: d.id === oldId ? row.id : d.id, documentId: row.id });
    }
    await db.thumbs.delete(oldId);
    await db.documents.delete(oldId);
    return row.id;
  });
}

/** Upgrade v1 → v2 (D28): troca as chaves pelo SHA-256 e leva rascunhos junto. Chamado dentro da transação do Dexie. */
export async function upgradeV2(tx: UpgradeTx): Promise<void> {
  const docs = await tx.table('documents').toArray() as DocumentRow[];
  const drafts = await tx.table('drafts').toArray() as DraftRow[];
  const r = migrateIdsV2(docs, drafts);
  if (r.skippedDocs || r.skippedDrafts) console.warn(`[db v2] linhas repetidas ou sem chave puladas: ${r.skippedDocs} documento(s), ${r.skippedDrafts} rascunho(s)`);
  if (!r.changed) return;
  await tx.table('drafts').clear();
  await tx.table('documents').clear();
  await tx.table('documents').bulkAdd(r.documents);
  await tx.table('drafts').bulkAdd(r.drafts);
}

export const db = new AppDB();

/* ---------- id estável (D28): SHA-256 do caminho em TS puro, síncrono, sem dependência ---------- */
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const utf8 = new TextEncoder();

/** SHA-256 (FIPS 180-4) de um texto em UTF-8, em hex minúsculo (64 caracteres). */
export function sha256Hex(text: string): string {
  const msg = utf8.encode(text);
  const bitLen = msg.length * 8;
  const total = ((msg.length + 9 + 63) >> 6) << 6;          // mensagem + 0x80 + 8 bytes do tamanho, em blocos de 64
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(total - 4, bitLen >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K256[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  let out = '';
  for (let i = 0; i < 8; i++) out += H[i].toString(16).padStart(8, '0');
  return out;
}

/** id estável a partir do caminho/uri: os primeiros 128 bits do SHA-256 do caminho em UTF-8 (32 hex). D28. */
export function idFor(uri: string): string {
  return sha256Hex(uri).slice(0, 32);
}

/**
 * Migração pura da v2 (D28): recalcula o id de cada documento pelo `uri` (o resto da linha vai junto: favorito,
 * última página, zoom, tags, miniatura, thumbState) e leva os rascunhos para o id novo (`documentId` e, quando o
 * rascunho usa o id do documento como chave, também `id`). Rascunho órfão (sem documento) fica como está (D53).
 * M-1 (Otto): nunca pode gerar chave repetida (o bulkAdd falharia e o banco ficaria travado). Linha sem `uri` em
 * texto mantém o id antigo; id ou caminho repetido fica só na 1ª ocorrência (as outras são puladas e contadas).
 * Idempotente: rodar de novo sobre o resultado não muda nada (`changed: false`).
 */
export function migrateIdsV2(docs: readonly DocumentRow[], drafts: readonly DraftRow[]):
  { documents: DocumentRow[]; drafts: DraftRow[]; changed: boolean; orphanDrafts: number; skippedDocs: number; skippedDrafts: number } {
  const map = new Map<string, string>();
  const ids = new Set<string>(), uris = new Set<string>();
  let changed = false, skippedDocs = 0, skippedDrafts = 0;
  const documents: DocumentRow[] = [];
  for (const d of docs) {
    if (!d || typeof d.id !== 'string') { skippedDocs++; changed = true; continue; }
    const hasUri = typeof d.uri === 'string' && d.uri.length > 0;
    const id = hasUri ? idFor(d.uri) : d.id;
    if (ids.has(id) || (hasUri && uris.has(d.uri))) { skippedDocs++; changed = true; if (!map.has(d.id)) map.set(d.id, id); continue; }
    ids.add(id); if (hasUri) uris.add(d.uri);
    if (!map.has(d.id)) map.set(d.id, id);   // id antigo repetido (não deveria existir): vale a 1ª linha
    if (id !== d.id) changed = true;
    documents.push({ ...d, id });
  }
  let orphanDrafts = 0;
  const draftIds = new Set<string>();
  const outDrafts: DraftRow[] = [];
  for (const r of drafts) {
    if (!r || typeof r.id !== 'string') { skippedDrafts++; changed = true; continue; }
    const docId = map.get(r.documentId);
    let row: DraftRow;
    if (docId === undefined) { orphanDrafts++; row = { ...r }; }
    else {
      const id = r.id === r.documentId ? docId : r.id;
      if (docId !== r.documentId || id !== r.id) changed = true;
      row = { ...r, id, documentId: docId };
    }
    if (draftIds.has(row.id)) { skippedDrafts++; changed = true; continue; }
    draftIds.add(row.id);
    outDrafts.push(row);
  }
  return { documents, drafts: outDrafts, changed, orphanDrafts, skippedDocs, skippedDrafts };
}
