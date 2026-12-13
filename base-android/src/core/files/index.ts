/**
 * Interface única de arquivos. As telas só falam com este módulo.
 * - Android: plugin nativo PdfLocator (varredura + gravação atômica begin/append/commit, com validação de caminho
 *   no nativo); leitura pelo servidor local do Capacitor, só de URIs conhecidos (A3); "Abrir com" e compartilhar em inbox.ts.
 * - Web (navegador/dev): seletor de arquivos; os arquivos ficam em memória durante a sessão; salvar = baixar.
 * iOS e desktop entram depois, com a mesma interface.
 */
import { Capacitor, registerPlugin, PluginListenerHandle } from '@capacitor/core';
import { db, idFor, DocumentRow } from '../db';
import { isReceivedPath, shareFile, shareFilesNative } from './inbox';

/**
 * D90: arquivo que não pôde ser apagado/movido/enviado. code: NOT_ALLOWED (fora das regras D23/G09), NOT_FOUND,
 * BUSY (sendo gravado), NOT_FILE (pasta ou link), SAME_FOLDER (já está na pasta), FAILED; reason em pt-BR.
 */
export interface FileFailure { path: string; code: string; reason: string; /** D4: igual ao pedido (como veio da tela). */ requested?: string }
/**
 * D90: arquivo movido (o "to" é o caminho final; o nome pode ter ganhado " (2)"). D4: `requested` é o caminho
 * exatamente como a tela pediu (case com d.uri por ele); `from` é o canônico, que pode ser diferente.
 */
export interface MovedFile { requested: string; from: string; to: string; name: string; folder: string; size: number; mtime: number }
/** D4: arquivo apagado: `requested` como a tela pediu (case com d.uri por ele), `path` o canônico. */
export interface DeletedFile { requested: string; path: string }
export interface FoundFile { path: string; name: string; folder: string; size: number; mtime: number }
interface PdfLocatorPlugin {
  checkAccess(): Promise<{ granted: boolean; sdk: number }>;
  requestAccess(): Promise<{ granted: boolean; sdk: number }>;
  scan(opts: { ignore?: string[] }): Promise<{ files: FoundFile[]; found: number; durationMs: number; cancelled: boolean; roots: string[] }>;
  cancelScan(): Promise<void>;
  stat(opts: { path: string }): Promise<{ exists: boolean; size: number; mtime: number; writable: boolean }>;
  beginWrite(opts: { path: string }): Promise<{ token: string; path: string }>;
  saveNew(opts: { name: string; protectedFrom?: string }): Promise<{ token: string; path: string; name: string }>;
  appendWrite(opts: { token: string; data: string }): Promise<void>;
  commitWrite(opts: { token: string }): Promise<{ path: string; name: string; folder: string; size: number; mtime: number }>;
  abortWrite(opts: { token: string }): Promise<void>;
  countBackups(): Promise<{ count: number; bytes: number }>;
  clearBackups(): Promise<{ removed: number; bytes: number }>;
  deleteProtectedOriginal(opts: { path: string }): Promise<{ removed: boolean; backupsRemoved: number }>;
  wipeAppData(): Promise<{ removed: number; bytes: number }>;
  deleteFiles(opts: { paths: string[] }): Promise<{ deleted: string[]; deletedItems: DeletedFile[]; failed: FileFailure[]; code: 'OK' | 'PARTIAL' }>;
  moveFiles(opts: { paths: string[]; destDir: string }): Promise<{ moved: MovedFile[]; failed: FileFailure[]; code: 'OK' | 'PARTIAL' }>;
  moveTargets(opts: { candidates?: string[] }): Promise<{ documentsPdf: string; allowed: string[] }>;
  addListener(ev: 'scanProgress', fn: (d: { found: number }) => void): Promise<PluginListenerHandle>;
}
const Native = registerPlugin<PdfLocatorPlugin>('PdfLocator');
export const isAndroid = Capacitor.getPlatform() === 'android';
export const canScanDevice = isAndroid;

/* ---------- permissão ---------- */
export type Access = 'granted' | 'denied' | 'unsupported';
export async function accessState(): Promise<Access> {
  if (!isAndroid) return 'unsupported';
  return (await Native.checkAccess()).granted ? 'granted' : 'denied';
}
export async function requestAccess(): Promise<Access> {
  if (!isAndroid) return 'unsupported';
  return (await Native.requestAccess()).granted ? 'granted' : 'denied';
}

/* ---------- varredura (F01) ---------- */
/** Varredura em andamento: quem chamar de novo recebe a mesma (abertura D61 × aba Arquivos × 'Procurar de novo'). */
let scanInFlight: Promise<{ found: number; durationMs: number }> | null = null;
export async function scanDevice(onProgress?: (found: number) => void): Promise<{ found: number; durationMs: number }> {
  const sub = onProgress ? await Native.addListener('scanProgress', d => onProgress(d.found)) : null;
  try {
    if (!scanInFlight) scanInFlight = runScan().finally(() => { scanInFlight = null; });
    return await scanInFlight;
  } finally { sub?.remove(); }
}
async function runScan(): Promise<{ found: number; durationMs: number }> {
  const startedAt = Date.now();
  {
    const ignore = (await db.roots.where('kind').equals('ignored').toArray()).map(r => r.path);
    const res = await Native.scan({ ignore });
    const seen = new Set<string>();
    await db.transaction('rw', db.documents, db.scanRuns, db.thumbs, async () => {
      for (const f of res.files) {
        const id = idFor(f.path);
        seen.add(id);
        const old = await db.documents.get(id);
        const row: DocumentRow = {
          ...(old ?? { favorite: 0, tags: [], source: 'scan' as const }),
          id, uri: f.path, name: f.name, folder: f.folder, sizeBytes: f.size, modifiedAt: f.mtime, missing: false,
        };
        if (old && (old.sizeBytes !== f.size || old.modifiedAt !== f.mtime)) { delete row.thumbState; await db.thumbs.delete(id); } // mudou: refazer miniatura
        await db.documents.put(row);
      }
      if (!res.cancelled) {
        // o que era da varredura e não apareceu mais: marca como sumido (não apaga: preserva favoritos)
        await db.documents.filter(d => d.source === 'scan' && !seen.has(d.id) && !d.missing).modify({ missing: true });
      }
      await db.scanRuns.put({ id: String(startedAt), startedAt, finishedAt: Date.now(), found: res.found, rootsScanned: res.roots, durationMs: res.durationMs });
    });
    return { found: res.found, durationMs: res.durationMs };
  }
}
export const cancelScan = () => (isAndroid ? Native.cancelScan() : Promise.resolve());

/**
 * S-B12 (lado JS, Luna): cancela a varredura em andamento e espera ela terminar de gravar no banco. O "Apagar todos os
 * dados" chama antes do wipe, para uma varredura atrasada não repor a lista depois. Nunca rejeita.
 */
export async function stopScanAndWait(): Promise<void> {
  const p = scanInFlight;
  if (!p) return;
  await cancelScan().catch(() => undefined);
  await p.catch(() => undefined);
}

/* ---------- web: arquivos escolhidos ficam em memória ---------- */
const memFiles = new Map<string, File>();
export async function pickFiles(): Promise<DocumentRow[]> {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/pdf,.pdf', multiple: true });
  const files: File[] = await new Promise(res => { input.onchange = () => res(Array.from(input.files ?? [])); input.click(); });
  const rows: DocumentRow[] = [];
  for (const f of files) {
    const uri = `mem:${f.name}:${f.size}:${f.lastModified}`;
    memFiles.set(uri, f);
    const row: DocumentRow = { id: idFor(uri), uri, name: f.name, folder: 'Escolhidos', sizeBytes: f.size, modifiedAt: f.lastModified, favorite: 0, tags: [], source: 'picker', missing: false };
    await db.documents.put(row); rows.push(row);
  }
  return rows;
}

/* ---------- ler ---------- */
/** G13 (D53): teto de leitura. O aviso a partir de 150 MB é da tela (Lia); acima deste teto o arquivo não abre. */
export const MAX_READ_BYTES = 500 * 1024 * 1024;
export const TOO_BIG_MESSAGE = 'Este PDF passa de 500 MB e não pode ser aberto neste PC.';

/** Arquivo acima do teto de quem leu (S-B10: as miniaturas usam 50 MB; o visualizador, o teto geral). */
export class TooBigError extends Error {
  constructor(message = TOO_BIG_MESSAGE) { super(message); this.name = 'TooBigError'; }
}
const tooBig = (max: number) => new TooBigError(max >= MAX_READ_BYTES ? TOO_BIG_MESSAGE : `Este PDF passa de ${Math.round(max / 1024 / 1024)} MB.`);
const abortErr = () => new DOMException('cancelado', 'AbortError');

/** Lê o corpo da resposta parando no teto (não confia só no Content-Length) e no abort (cancela o leitor). */
async function readCapped(res: Response, max = MAX_READ_BYTES, signal?: AbortSignal): Promise<Uint8Array> {
  const declared = Number(res.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > max) { await res.body?.cancel().catch(() => undefined); throw tooBig(max); }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > max) throw tooBig(max);
    return buf;
  }
  const reader = res.body.getReader();
  const stop = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', stop, { once: true });
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw abortErr();
      const { done, value } = await reader.read();
      if (signal?.aborted) throw abortErr();
      if (done) break;
      total += value.length;
      if (total > max) { await reader.cancel().catch(() => undefined); throw tooBig(max); }
      parts.push(value);
    }
  } finally { signal?.removeEventListener('abort', stop); }
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/**
 * Lê um arquivo da lista. `o.maxBytes` (S-B10): teto de quem chama, conferido no tamanho REAL na hora (stat no Android,
 * File.size no navegador) antes de ler e de novo durante a leitura; nunca acima de MAX_READ_BYTES. `o.signal` para a
 * leitura de verdade (fetch e leitor). Acima do teto: TooBigError.
 */
/**
 * O arquivo ainda pode ser lido agora? Arquivo escolhido pelo seletor ('mem:') só existe na memória desta sessão: depois
 * que o app reinicia ele some, mesmo que ainda esteja na lista. Os de caminho real são conferidos na hora da leitura.
 */
export function arquivoDisponivel(uri: string): boolean {
  return !uri.startsWith('mem:') || memFiles.has(uri);
}

export async function readBytes(uri: string, o: { maxBytes?: number; signal?: AbortSignal } = {}): Promise<Uint8Array> {
  const max = Math.min(o.maxBytes ?? MAX_READ_BYTES, MAX_READ_BYTES);
  if (o.signal?.aborted) throw abortErr();
  if (uri.startsWith('mem:')) {
    const f = memFiles.get(uri);
    if (!f) {
      // Miniaturas: "não disponível" é diferente de falha de leitura (o app reiniciou e o arquivo escolhido sumiu da memória)
      const e = new Error('O arquivo escolhido não está mais disponível. Escolha de novo.');
      e.name = 'NaoDisponivel';
      throw e;
    }
    if (f.size > max) throw tooBig(max);
    return new Uint8Array(await f.arrayBuffer());
  }
  // A3: só lê o que o app conhece (lista de documentos ou recebido agora); o nativo ainda barra o resto com 403.
  const known = isReceivedPath(uri) || (await db.documents.where('uri').equals(uri).count()) > 0;
  if (!known) throw new Error('Este arquivo não está na sua lista. Abra-o pela tela Arquivos.');
  if (isAndroid) {
    // confere o tamanho antes de baixar tudo para a memória (o stat não registra nada na lista do G09)
    const st = await Native.stat({ path: uri }).catch(() => null);
    if (st && st.size > max) throw tooBig(max);
  }
  if (o.signal?.aborted) throw abortErr();
  const res = await fetch(Capacitor.convertFileSrc(uri.split('/').map(encodeURIComponent).join('/')), o.signal ? { signal: o.signal } : undefined);
  if (!res.ok) throw new Error(res.status === 404 || res.status === 403 ? 'Arquivo não encontrado. Ele pode ter sido movido ou apagado.' : `Erro ${res.status} ao abrir o arquivo.`);
  return readCapped(res, max, o.signal);
}

/* ---------- gravar (atômico no Android) ---------- */
function toBase64(bytes: Uint8Array): string {
  let s = ''; const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)));
  return btoa(s);
}
const CHUNK = 3 * 1024 * 1024; // múltiplo de 3: cada pedaço vira base64 sem padding no meio

/** Envia os bytes para uma gravação aberta e fecha (commit). Em erro, desiste e apaga o temporário. */
async function writeAll(token: string, bytes: Uint8Array) {
  try {
    for (let off = 0; off < bytes.length; off += CHUNK) {
      await Native.appendWrite({ token, data: toBase64(bytes.subarray(off, Math.min(off + CHUNK, bytes.length))) });
    }
    return await Native.commitWrite({ token });
  } catch (e) {
    await Native.abortWrite({ token }).catch(() => undefined);
    throw e;
  }
}

function download(bytes: Uint8Array, name: string): Blob {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return blob;
}

/** Sobrescreve o PDF do documento (atômico no Android, com backup do original no cache). */
export async function saveBytes(doc: DocumentRow, bytes: Uint8Array): Promise<void> {
  if (doc.uri.startsWith('mem:')) {
    const blob = download(bytes, doc.name);
    memFiles.set(doc.uri, new File([blob], doc.name, { type: 'application/pdf' }));
    return;
  }
  const { token } = await Native.beginWrite({ path: doc.uri });
  const info = await writeAll(token, bytes);
  await db.documents.update(doc.id, { sizeBytes: info.size, modifiedAt: info.mtime, thumbState: undefined });
  await db.thumbs.delete(doc.id).catch(() => undefined);   // I-1 (v3): a miniatura mora em `thumbs`
}

/**
 * Cria um PDF novo em Documents/PDF/ (nome único) e registra na lista com source 'created'.
 * `protectedFrom`: caminho do original quando o novo é a cópia protegida dele (F5; use saveProtectedCopy).
 */
export async function saveNew(name: string, bytes: Uint8Array, protectedFrom?: string): Promise<DocumentRow> {
  if (!isAndroid) {
    const clean = (name.replace(/[\\/\u0000-\u001f]/g, '_').replace(/\.\.+/g, '.').trim().slice(0, 120) || 'Documento').replace(/\.pdf$/i, '') + '.pdf';
    const blob = download(bytes, clean);
    const uri = `mem:${clean}:${bytes.length}:${Date.now()}`;
    memFiles.set(uri, new File([blob], clean, { type: 'application/pdf' }));
    const row: DocumentRow = { id: idFor(uri), uri, name: clean, folder: 'Criados', sizeBytes: bytes.length, modifiedAt: Date.now(), favorite: 0, tags: [], source: 'created', missing: false };
    await db.documents.put(row);
    return row;
  }
  const { token } = await Native.saveNew(protectedFrom ? { name, protectedFrom } : { name });
  const info = await writeAll(token, bytes);
  const id = idFor(info.path);
  const old = await db.documents.get(id);
  const row: DocumentRow = {
    ...(old ?? { favorite: 0 as const, tags: [] }),
    id, uri: info.path, name: info.name, folder: info.folder, sizeBytes: info.size, modifiedAt: info.mtime,
    source: 'created', missing: false,
  };
  delete row.thumbState;
  await db.documents.put(row);
  await db.thumbs.delete(id).catch(() => undefined);   // I-1 (v3)
  return row;
}

/** Registra na lista um PDF que o nativo já gravou em Documents/PDF (conversões X → PDF; Fase C). */
export async function registrarPdfGravado(info: { path: string; name: string; folder: string; size: number; mtime: number }): Promise<void> {
  const id = idFor(info.path);
  const old = await db.documents.get(id);
  const row: DocumentRow = {
    ...(old ?? { favorite: 0 as const, tags: [] }),
    id, uri: info.path, name: info.name, folder: info.folder, sizeBytes: info.size, modifiedAt: info.mtime,
    source: 'created', missing: false,
  };
  delete row.thumbState;
  await db.documents.put(row);
  await db.thumbs.delete(id).catch(() => undefined);
}

/** Compartilha o PDF (Android: seletor do sistema; web: Web Share ou download). */
export async function share(doc: DocumentRow): Promise<void> {
  if (isAndroid && !doc.uri.startsWith('mem:')) { await shareFile(doc.uri, doc.name); return; }
  const bytes = await readBytes(doc.uri);
  const file = new File([bytes], doc.name, { type: 'application/pdf' });
  const nav = navigator as Navigator & { canShare?(d: { files: File[] }): boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) await nav.share({ files: [file], title: doc.name });
  else download(bytes, doc.name);
}

/* ---------- utilidades de exibição ---------- */
export function fmtSize(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
export function fmtDate(ms: number): string {
  const d = new Date(ms), now = new Date();
  const day = 864e5, diff = (now.setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / day;
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'ontem';
  return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
export function shortFolder(folder: string): string {
  return folder.replace(/^\/storage\/emulated\/0\/?/, '').replace(/^Android\/media\/com\.whatsapp\/WhatsApp\/Media\//, 'WhatsApp/') || 'Armazenamento interno';
}
export { clearInbox, keepReceived, receivedEditPlan } from './inbox';

/* ---------- apagar e contar (Onda 2 da Luna: F4, F5, G22) ---------- */

/** G09: código do erro quando o arquivo não está na lista de caminhos que o app pode gravar por cima. */
export const NOT_ALLOWED_CODE = 'NOT_ALLOWED';

/** F4: quantas cópias de segurança existem e quanto ocupam. No navegador: nenhuma. */
export async function countBackups(): Promise<{ count: number; bytes: number }> {
  if (!isAndroid) return { count: 0, bytes: 0 };
  return Native.countBackups();
}

/**
 * Chamada nativa que pede confirmação no Android (S-B1/D58): "Cancelar" ou fechar o diálogo vira null.
 * S-B13: com um diálogo já aberto, ou logo depois de 3 "Cancelar" seguidos (30 s), o nativo recusa com o código
 * BUSY e mensagem em pt-BR (vem como erro).
 */
async function confirmed<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if ((e as { code?: string })?.code === 'CANCELLED') return null;
    throw e;
  }
}

/**
 * F4: apaga todas as cópias de segurança (cacheDir/backups). S-B1: o Android mostra a confirmação (nativa,
 * fora do alcance do JS; a tela não precisa de outra). null = o usuário cancelou. Sem cópias, não pergunta.
 * Erro: CLEAR_FAILED, mensagem em pt-BR.
 */
export async function clearBackups(): Promise<{ removed: number; bytes: number } | null> {
  if (!isAndroid) return { removed: 0, bytes: 0 };
  return confirmed(Native.clearBackups());
}

/**
 * F5 (DB-6, D58): cria a cópia protegida de `origin` (como saveNew) e marca o original como apagável depois.
 * O nativo só aceita apagar se a cópia gravada estiver criptografada (/Encrypt) e o original estiver na lista do G09;
 * fora disso a cópia é criada do mesmo jeito e o original apenas não fica apagável.
 */
export function saveProtectedCopy(name: string, bytes: Uint8Array, origin: DocumentRow): Promise<DocumentRow> {
  return saveNew(name, bytes, origin.uri.startsWith('mem:') ? undefined : origin.uri);
}

/**
 * F5 (DB-6, D58): apaga o original sem senha de um "Proteger" desta sessão e todas as cópias de segurança dele.
 * O Android mostra a confirmação (nativa, fora do alcance do JS). Devolve null se o usuário cancelar.
 * Erros vêm em pt-BR. A linha do documento no banco fica com a tela (marcar missing ou tirar da lista).
 */
export async function deleteProtectedOriginal(origin: DocumentRow): Promise<{ backupsRemoved: number } | null> {
  if (!isAndroid || origin.uri.startsWith('mem:')) return null;
  const r = await confirmed(Native.deleteProtectedOriginal({ path: origin.uri }));
  return r ? { backupsRemoved: r.backupsRemoved } : null;
}

/**
 * G22 (D26): parte nativa do "Apagar todos os dados": recebidos, cópias de segurança, cópias de Compartilhar,
 * temporários e a lista do G09. Nunca Documents/PDF. O Dexie e as configurações são da tela (Luna).
 * S-B1: o Android mostra a confirmação nativa (pode ser a 2ª da dupla confirmação da D26). null = cancelou;
 * nesse caso a tela NÃO deve apagar o Dexie. Erro: WIPE_FAILED, mensagem em pt-BR.
 */
export async function wipeAppData(): Promise<{ removed: number; bytes: number } | null> {
  if (!isAndroid) return { removed: 0, bytes: 0 };
  return confirmed(Native.wipeAppData());
}

/**
 * D47: marca missing=true os documentos recebidos ("Abrir com") cujo arquivo sumiu (ex.: a limpeza do fechamento
 * apagou um recebido não salvo). Roda em segundo plano; erro ou caminho recusado não marca (na dúvida, não esconde).
 */
export async function markMissingReceived(): Promise<number> {
  if (!isAndroid) return 0;
  const rows = await db.documents.filter(d => d.source === 'openWith' && !d.missing).toArray();
  let n = 0;
  for (const d of rows) {
    try {
      if (!(await Native.stat({ path: d.uri })).exists) { await db.documents.update(d.id, { missing: true }); n++; }
    } catch { /* segue para o próximo */ }
  }
  return n;
}

/* ---------- D90: seleção múltipla (apagar, mover, enviar) ---------- */
/*
 * Códigos de erro (vêm em e.code, mensagem em pt-BR em e.message; quando há lista, em e.data.failed):
 * INVALID (lista vazia ou mais de 500 / 100 para enviar), NOT_ALLOWED (nenhum arquivo ou a pasta passa nas regras
 * D23/G09), BUSY (já há uma confirmação aberta), FAILED (confirmou, mas nada foi feito), NO_APP, SHARE_FAILED.
 * Cancelar no diálogo nativo vira null. Sucesso com alguma falha: code 'PARTIAL' e a lista em failed.
 */
const MEM_FAILURE = 'Disponível só no app Android.';
const memFail = (path: string): FileFailure => ({ path, requested: path, code: 'NOT_ALLOWED', reason: MEM_FAILURE });
function splitMem(paths: string[]): { native: string[]; failed: FileFailure[] } {
  const native: string[] = [];
  const failed: FileFailure[] = [];
  for (const p of paths) (p.startsWith('mem:') ? failed.push(memFail(p)) : native.push(p));
  return { native, failed };
}

/**
 * D90: apaga arquivos REAIS do PC (só os da lista D23/G09), depois da confirmação NATIVA do Android
 * (quantidade e até 3 nomes). Leva junto as cópias de segurança. null = o usuário cancelou.
 * A tela atualiza a lista (Dexie) com `deletedItems[].requested` (D4: `deleted` traz só os canônicos).
 */
export async function deleteFiles(paths: string[]): Promise<{ deleted: string[]; deletedItems: DeletedFile[]; failed: FileFailure[]; code: 'OK' | 'PARTIAL' } | null> {
  const { native, failed } = splitMem(paths);
  if (!isAndroid || native.length === 0) return { deleted: [], deletedItems: [], failed: [...failed, ...native.map(memFail)], code: 'PARTIAL' };
  const r = await confirmed(Native.deleteFiles({ paths: native }));
  if (!r) return null;
  const all = [...failed, ...r.failed];
  return { deleted: r.deleted, deletedItems: r.deletedItems ?? [], failed: all, code: all.length ? 'PARTIAL' : 'OK' };
}

/**
 * D90: quais pastas podem receber arquivos movidos. Passe as pastas que a lista conhece (ex.: os `folder` dos
 * documentos); o nativo devolve só as permitidas (canônicas) e o caminho de Documents/PDF (sempre permitido).
 */
export async function moveTargets(candidates: string[]): Promise<{ documentsPdf: string; allowed: string[] }> {
  if (!isAndroid) return { documentsPdf: '', allowed: [] };
  return Native.moveTargets({ candidates });
}

/**
 * D90: move arquivos REAIS para `destDir` (Documents/PDF ou pasta conhecida da varredura), depois da confirmação
 * NATIVA. Nunca substitui: nome repetido vira "nome (2).pdf". Backups e lista do G09 acompanham. Pasta recusada:
 * rejeita com NOT_ALLOWED (mensagem pt-BR).
 * null = o usuário cancelou. A tela atualiza a lista (uri/folder/id) com `moved` (case por `requested`, D4).
 */
export async function moveFiles(paths: string[], destFolder: string): Promise<{ moved: MovedFile[]; failed: FileFailure[]; code: 'OK' | 'PARTIAL' } | null> {
  const { native, failed } = splitMem(paths);
  if (!isAndroid || native.length === 0) return { moved: [], failed: [...failed, ...native.map(memFail)], code: 'PARTIAL' };
  const r = await confirmed(Native.moveFiles({ paths: native, destDir: destFolder }));
  if (!r) return null;
  const all = [...failed, ...r.failed];
  return { moved: r.moved, failed: all, code: all.length ? 'PARTIAL' : 'OK' };
}

/**
 * D90: envia vários PDFs pelo seletor do Android (ACTION_SEND_MULTIPLE, até 100 arquivos e 1 GB). Não pede
 * confirmação própria: o seletor do sistema é a escolha do usuário. No navegador, compartilha um por um se der.
 */
export async function shareFiles(paths: string[]): Promise<{ shared: number; failed: FileFailure[]; code: 'OK' | 'PARTIAL' }> {
  const { native, failed } = splitMem(paths);
  if (!isAndroid || native.length === 0) return { shared: 0, failed: [...failed, ...native.map(memFail)], code: 'PARTIAL' };
  const r = await shareFilesNative(native);
  const all = [...failed, ...r.failed];
  return { shared: r.shared, failed: all, code: all.length ? 'PARTIAL' : 'OK' };
}
