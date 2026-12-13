/**
 * Abrir PDF de entrada e limpar objetos soltos: utilidades comuns das ferramentas e da edição (WP4).
 * Arquivo à parte para evitar import circular entre pages.ts e security.ts.
 * Fase A: abertura única (openSrc) com pré-checagem de bomba (D24), origem da cifra (D14/D36), passwordKind (D20)
 * e validação de estrutura (T4/C11).
 */
import { PDFArray, PDFDict, PDFDocument, PDFRef, PDFStream } from '@cantoo/pdf-lib';
import type { PDFContext, PDFObject } from '@cantoo/pdf-lib';
import { checkPassword, readCipherDict } from './cipher.ts';
import { BOMB_LIMIT, BOMB_MESSAGE, STRUCT_MESSAGE, bombReason, isBombError, scanPdf } from './bomb.ts';
import type { CipherCheck, CipherDict } from './cipher.ts';

const INVALID = 'Este arquivo não é um PDF válido ou está corrompido.';

/* ---------- D24/D38: pré-checagem de bomba de descompressão (medida em bomb.ts) ---------- */

export { BOMB_LIMIT, BOMB_MESSAGE } from './bomb.ts';

export interface BombAssessment { ok: boolean; over: boolean; inflated: number; message?: string }

/**
 * D24 (pura, sem gravar nada): mede quanto o PDF ocupa descomprimido ANTES de entregá-lo ao processador de edição.
 * Rodada 2 (CV5/I2/A-04): a medida usa o parser do próprio pdf-lib, a cadeia inteira de filtros (com /Filter e
 * /DecodeParms indiretos), decifra PDFs cifrados (com `password` ou com a senha vazia do "só dono") e tem teto
 * global; os object streams que o pdf-lib descomprime ao abrir passam sempre pelo medidor (ver bomb.ts).
 * Devolve { ok, over, inflated, message } (ok=false e message em português quando passa do teto).
 */
export async function assessBomb(bytes: Uint8Array, limit = BOMB_LIMIT, password?: string): Promise<BombAssessment> {
  const r = await scanPdf(bytes, limit, password);
  return r.over ? { ok: false, over: true, inflated: r.inflated, message: bombReason(r) } : { ok: true, over: false, inflated: r.inflated };
}

/* ---------- origem da cifra de cada documento aberto (D14/D36) ---------- */

/**
 * Como o documento foi aberto: a cifra original e o que a senha informada permite saber. Fica só na memória.
 * `typed` é a senha como o usuário a digitou (A-01): é ela que vai para a saída R6 (em UTF-8) e para a
 * conferência da saída, e não a sua versão em bytes Latin-1, que perde os caracteres acima de U+00FF.
 */
export interface EncOrigin extends CipherCheck { dict: CipherDict; typed: string }
const origins = new WeakMap<PDFDocument, EncOrigin>();
/** Cifra original de um documento aberto por openSrc (undefined = o arquivo não era cifrado). */
export const encOrigin = (doc: PDFDocument): EncOrigin | undefined => origins.get(doc);

/** Confere se o que o parser montou é um PDF de verdade (C11/T4: só o cabeçalho, catálogo ausente, sem páginas). */
function assertStructure(doc: PDFDocument) {
  let ok = false;
  try { ok = doc.catalog instanceof PDFDict && doc.getPageCount() > 0; } catch { ok = false; }
  if (!ok) throw new Error(INVALID);
}

/** Construtor do PDFDocument (privado na tipagem; é o mesmo que o PDFDocument.load usa). */
const docOf = (ctx: PDFContext) => new (PDFDocument as unknown as new (c: PDFContext, ignoreEncryption: boolean, updateMetadata: boolean) => PDFDocument)(ctx, true, false);

/**
 * D24 + leitura sem decifrar: mede (bomb.ts) e devolve o documento do mesmo parse (sem um segundo parse) e o
 * /Encrypt, se for um dicionário (/Encrypt que não é dicionário = sem cifra). Bomba = mensagem de bomba.
 */
async function loadRaw(bytes: Uint8Array, password?: string): Promise<{ raw: PDFDocument; enc?: CipherDict }> {
  const r = await scanPdf(bytes, BOMB_LIMIT, password);
  if (r.over) throw new Error(bombReason(r));
  if (!r.ctx) throw new Error(INVALID);
  const ctx = r.ctx;
  let raw: PDFDocument;
  const ref = ctx.trailerInfo.Encrypt;
  let d: PDFObject | undefined;
  try { d = ref ? ctx.lookup(ref) : undefined; } catch { d = undefined; }
  if (!(d instanceof PDFDict)) {
    ctx.trailerInfo.Encrypt = undefined;
    try { raw = docOf(ctx); } catch { throw new Error(INVALID); }
    return { raw };
  }
  try { raw = docOf(ctx); } catch { throw new Error(INVALID); }
  return { raw, enc: readCipherDict(ctx, d) };
}

/** Confere a senha contra o /Encrypt; erros em português (T2: sem senha num PDF com senha de usuário = recusa). */
async function check(enc: CipherDict, password?: string): Promise<CipherCheck> {
  const r = await checkPassword(enc, password ?? '');
  if (r) return r;
  if (password) throw new Error('Senha incorreta para este PDF.');
  throw new Error('Este PDF está protegido por senha. Informe a senha para continuar.');
}

/**
 * Abre um PDF de entrada para editar ou para as ferramentas (único caminho: loadForEdit usa este também).
 * 1) D24: mede a expansão no próprio parse (bomb.ts: cadeia inteira, decifrado, teto global) e recusa bomba.
 * 2) Sem cifra: devolve o documento. Com cifra: confere a senha (sem senha = tenta a vazia, o "só dono" que os
 *    leitores abrem direto), decifra com o pdf-lib e guarda a origem da cifra para a gravação (D14/D36).
 * 3) T4/C11: arquivo sem catálogo ou sem páginas = "não é um PDF válido".
 */
export async function openSrc(bytes: Uint8Array, password?: string): Promise<PDFDocument> {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error(INVALID);
  const { raw, enc } = await loadRaw(bytes, password);
  if (!enc) { assertStructure(raw); return raw; }
  const ck = await check(enc, password);
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { password: password ?? '', updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
  } catch (e) {
    // rede de proteção do bomb.ts no parse decifrado (teto global ou da estrutura, A-10)
    if (isBombError(e)) throw new Error((e as Error).message === STRUCT_MESSAGE ? STRUCT_MESSAGE : BOMB_MESSAGE);
    const msg = (e as Error)?.message ?? '';
    if (/password/i.test(msg)) throw new Error('Senha incorreta para este PDF.');
    if (/crypt|cipher/i.test(msg)) throw new Error('Este PDF usa um tipo de proteção que o app não consegue abrir para edição.');
    throw new Error(INVALID);
  }
  assertStructure(doc);
  origins.set(doc, { ...ck, dict: enc, typed: password ?? '' });
  return doc;
}

/**
 * D20: como a senha abre o arquivo. 'none' = não é cifrado; 'user' = vale como senha de usuário (inclusive a vazia
 * do "só dono"); 'owner' = só vale como senha de dono. Senha errada → Error('Senha incorreta.'); sem senha num
 * PDF com senha de usuário → Error('Este PDF está protegido por senha. ...').
 */
export async function passwordKindImpl(bytes: Uint8Array, password?: string): Promise<'none' | 'user' | 'owner'> {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error(INVALID);
  const { enc } = await loadRaw(bytes, password);
  if (!enc) return 'none';
  const r = await checkPassword(enc, password ?? '');
  if (r) return r.kind;
  if (password) throw new Error('Senha incorreta.');
  throw new Error('Este PDF está protegido por senha. Informe a senha para continuar.');
}

/** Visita os filhos diretos (sem seguir referências) de um objeto: dict, array ou o dicionário de um stream. */
function children(obj: PDFObject | undefined, fn: (child: PDFObject) => void) {
  if (obj instanceof PDFDict) for (const [, v] of obj.entries()) fn(v);
  else if (obj instanceof PDFArray) for (let i = 0; i < obj.size(); i++) fn(obj.get(i));
  else if (obj instanceof PDFStream) for (const [, v] of obj.dict.entries()) fn(v);
}

/** Remove do arquivo todo objeto que não é alcançável a partir do trailer (Root e Info). */
export function pruneUnreachable(doc: PDFDocument): number {
  const ctx = doc.context;
  const seen = new Set<PDFRef>();
  const stack: PDFObject[] = [];
  const roots = [ctx.trailerInfo.Root, ctx.trailerInfo.Info] as (PDFObject | undefined)[];
  for (const r of roots) if (r) stack.push(r);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      const v = ctx.lookup(o);
      if (v) stack.push(v);
    } else children(o, c => stack.push(c));
  }
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref)) { ctx.delete(ref); removed++; }
  return removed;
}

