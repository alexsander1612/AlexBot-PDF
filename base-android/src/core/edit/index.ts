/**
 * Cliente do worker de edição. Toda gravação do app passa por aqui (o pdf-lib não roda na thread da interface).
 * - Cada pedido tem um id; a resposta casa pelo id.
 * - Os bytes são COPIADOS e a cópia é transferida (o chamador continua com o seu Uint8Array intacto). G13: o último
 *   parâmetro `move` (padrão false) transfere sem copiar, para quem não precisa mais dos bytes.
 * - Timeout de 120 s: mata o worker (terminate), rejeita tudo o que estava pendente e cria outro no próximo pedido.
 * As funções puras (*Impl) ficam em ./apply.ts, para os testes no node.
 */
import type { ApplyOpts, EditOp, PageSpec } from './ops';
import type { EditFn, EditRequest, EditResponse } from './edit.worker';
import type { CompressLevel } from './handlers/compress';
import type { ProtectOpts } from './handlers/security';
import type { ImagesOpts } from './handlers/images';
import type { ResultadoEdicao } from './apply';

export type { ApplyOpts, EditOp, PageSpec, CompressLevel, ProtectOpts, ImagesOpts, ResultadoEdicao };
/** Códigos de aviso da gravação (valor e tipo), para a interface mostrar o texto certo. */
export { AVISO_FONTE_TROCADA } from './avisos';
export type { AvisoEdicao } from './avisos';

const TIMEOUT_MS = 120_000;
let worker: Worker | null = null;
let seq = 0;
/** Resposta crua do worker: o resultado e, quando a função tem aviso, a lista de avisos. */
type RespostaWorker = { out: Uint8Array | string; avisos?: string[] };
const pending = new Map<number, { resolve(r: RespostaWorker): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();

function failAll(msg: string) {
  for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error(msg)); }
  pending.clear();
}
function reset(msg: string) {
  worker?.terminate(); worker = null;
  failAll(msg);
}
function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./edit.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<EditResponse>) => {
    const r = e.data; const p = pending.get(r.id); if (!p) return;
    pending.delete(r.id); clearTimeout(p.timer);
    if (r.ok) p.resolve({ out: r.out, avisos: r.avisos }); else p.reject(new Error(r.error));
  };
  w.onerror = e => { e.preventDefault(); reset(`Falha no processador de PDF: ${e.message || 'erro inesperado'}.`); };
  w.onmessageerror = () => reset('Falha ao trocar dados com o processador de PDF.');
  worker = w;
  return w;
}

/** Envia um pedido ao worker e espera a resposta (com os avisos, se houver). Timeout de 120 s mata o worker. */
function callRaw(fn: EditFn, args: unknown[], transfer: Transferable[]): Promise<RespostaWorker> {
  const w = getWorker();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('A operação demorou mais de 2 minutos e foi cancelada.'));
      reset('Operação cancelada porque outra demorou demais. Tente de novo.');
    }, TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    w.postMessage({ id, fn, args } satisfies EditRequest, transfer);
  });
}

/** Igual a callRaw, mas devolve só o resultado (contrato antigo das funções sem aviso). */
function callAny(fn: EditFn, args: unknown[], transfer: Transferable[]): Promise<Uint8Array | string> {
  return callRaw(fn, args, transfer).then(r => r.out);
}

async function call(fn: EditFn, args: unknown[], transfer: Transferable[]): Promise<Uint8Array> {
  const r = await callAny(fn, args, transfer);
  if (!(r instanceof Uint8Array)) throw new Error('Resposta inesperada do processador de PDF.');
  return r;
}

/**
 * Cópia própria para transferir sem esvaziar o buffer de quem chamou.
 * G13: com `move` = true NÃO copia: o buffer é TRANSFERIDO ao worker e o Uint8Array do chamador fica vazio
 * (byteLength 0). Só para quem não usa mais os bytes depois (economiza uma cópia do arquivo inteiro na memória).
 * Se o Uint8Array é só um pedaço de um buffer maior (subarray), copia mesmo assim (não dá para transferir parte).
 */
const own = (b: Uint8Array, move = false) => (move && b.byteOffset === 0 && b.byteLength === b.buffer.byteLength && b.buffer instanceof ArrayBuffer ? b : b.slice());

export function applyEdits(bytes: Uint8Array, ops: EditOp[], o?: ApplyOpts, move = false): Promise<Uint8Array> {
  const b = own(bytes, move);
  return call('applyEdits', [b, ops, o], [b.buffer]);
}
/** Igual a applyEdits, mas devolve também os avisos da gravação (ex.: AVISO_FONTE_TROCADA). Os bytes voltam transferidos. */
export async function applyEditsComAvisos(bytes: Uint8Array, ops: EditOp[], o?: ApplyOpts, move = false): Promise<ResultadoEdicao> {
  const b = own(bytes, move);
  const r = await callRaw('applyEditsAvisos', [b, ops, o], [b.buffer]);
  if (!(r.out instanceof Uint8Array)) throw new Error('Resposta inesperada do processador de PDF.');
  return { bytes: r.out, avisos: r.avisos ?? [] };
}
export function reorganize(bytes: Uint8Array, pages: PageSpec[], o?: ApplyOpts, move = false): Promise<Uint8Array> {
  const b = own(bytes, move);
  return call('reorganize', [b, pages, o], [b.buffer]);
}
export function mergePdfs(inputs: { bytes: Uint8Array; password?: string }[]): Promise<Uint8Array> {
  const copies = inputs.map(i => ({ bytes: own(i.bytes), password: i.password }));
  return call('mergePdfs', [copies], copies.map(c => c.bytes.buffer));
}
export function compressPdf(bytes: Uint8Array, level: CompressLevel, o?: ApplyOpts, move = false): Promise<Uint8Array> {
  const b = own(bytes, move);
  return call('compressPdf', [b, level, o], [b.buffer]);
}
export function protectPdf(bytes: Uint8Array, p: ProtectOpts, o?: ApplyOpts, move = false): Promise<Uint8Array> {
  const b = own(bytes, move);
  return call('protectPdf', [b, p, o], [b.buffer]);
}
/**
 * D20: como a senha abre o arquivo. 'none' = sem cifra; 'user' = vale como senha de usuário (inclusive a vazia, no
 * PDF "só dono"); 'owner' = só vale como senha de dono. Rejeita com 'Senha incorreta.' se não abrir, ou com
 * 'Este PDF está protegido por senha. ...' sem senha num PDF com senha de usuário. Nada é guardado.
 */
export type PasswordKind = 'none' | 'user' | 'owner';
export async function passwordKind(bytes: Uint8Array, password?: string): Promise<PasswordKind> {
  const b = own(bytes);
  const r = await callAny('passwordKind', [b, password], [b.buffer]);
  if (r !== 'none' && r !== 'user' && r !== 'owner') throw new Error('Resposta inesperada do processador de PDF.');
  return r;
}
/** Blobs vão por clonagem estruturada (não são transferíveis). */
export function imagesToPdf(images: Blob[], o: ImagesOpts): Promise<Uint8Array> {
  return call('imagesToPdf', [images, o], []);
}

/**
 * Dividir (WP4): um PDF por parte; cada parte é uma lista de páginas (base 0). Roda no worker, uma parte por vez
 * (reaproveita `reorganize`, que já descarta o que a parte não usa). `onPart` informa o progresso (partes prontas).
 */
export async function splitPdf(bytes: Uint8Array, parts: number[][], o?: ApplyOpts, onPart?: (done: number, total: number) => void): Promise<Uint8Array[]> {
  const outs: Uint8Array[] = [];
  for (const p of parts) {
    outs.push(await reorganize(bytes, p.map(src => ({ src })), o));
    onPart?.(outs.length, parts.length);
  }
  return outs;
}
