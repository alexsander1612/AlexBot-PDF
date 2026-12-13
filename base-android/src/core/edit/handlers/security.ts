/**
 * Proteger com senha. Dono: WP4. SEMPRE AES-256 (A10): /V 5, /R 6 (ISO 32000-2), nunca RC4.
 *
 * O @cantoo/pdf-lib cifra o conteúdo com AES-256 (AESV3) quando a versão do cabeçalho é "1.7ext3", mas grava
 * /R 5 (extensão antiga da Adobe, cujo hash de senha é um SHA-256 simples e rápido de atacar). Aqui o conteúdo
 * continua sendo cifrado pelo pdf-lib com a chave de arquivo dele, e as entradas de senha (/U /UE /O /OE) são
 * refeitas com o algoritmo 2.B do R6 (hash iterado SHA-256/384/512 + AES), via WebCrypto (worker e node).
 * /Perms só depende da chave e de /P, então vale igual para R5 e R6.
 * O pdf-lib 2.3 só cifra STREAMS: as strings (nomes e valores de campos, título, textos de anotações e do sumário)
 * ficariam em claro e os leitores as leriam como lixo/vazias. Por isso as strings são cifradas aqui (encryptStrings).
 */
import { PDFArray, PDFDict, PDFDocument, PDFHeader, PDFHexString, PDFName, PDFNumber, PDFRef, PDFStream, PDFString } from '@cantoo/pdf-lib';
import type { PDFObject } from '@cantoo/pdf-lib';
import type { ApplyOpts } from '../ops.ts';
import { encOrigin, openSrc, passwordKindImpl } from './source.ts';
import type { EncOrigin } from './source.ts';
import { aesCbcNoPad, cat, checkPassword, hashR6, pdfDocDecode, pdfLibPwBytes, permsEntry, permsForR6, random, readCipherDict, same } from './cipher.ts';
import type { CipherDict } from './cipher.ts';
import { stripActive } from './sanitize.ts';
import { passwordProblem, passwordTechProblem } from '../../../tools/protect/password.ts';

export interface ProtectOpts { userPassword: string; ownerPassword?: string }

export { passwordProblem, hashR6 };

/**
 * D20: como a senha abre o arquivo: 'none' (sem cifra), 'user' (vale como senha de usuário, inclusive a vazia do
 * "só dono") ou 'owner' (só vale como senha de dono). Senha errada → Error('Senha incorreta.'); sem senha num PDF
 * com senha de usuário → Error('Este PDF está protegido por senha. ...'). Não guarda nada.
 */
export const passwordKind = (bytes: Uint8Array, password?: string): Promise<'none' | 'user' | 'owner'> => passwordKindImpl(bytes, password);

const toHex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

/**
 * Bytes da senha no R6 (A-01): SEMPRE UTF-8, até 127 bytes, exatamente como o pdf.js (unescape(encodeURIComponent))
 * e o pdf-lib leem uma senha R6, e como manda a norma (UTF-8 após SASLprep). Sem normalização NFKC: ela mudaria
 * caracteres como "ª", "º" e "²", e o pdf.js e o pdf-lib não normalizam, então a senha deixaria de abrir neles.
 * É a mesma função que confere senhas (cipher.ts), então gravar e conferir nunca divergem.
 */
const pwBytes = (pw: string): Uint8Array => pdfLibPwBytes(pw, 6);

/** Entradas /U /UE /O /OE do R6 para uma chave de arquivo de 32 bytes. */
export async function r6Entries(fileKey: Uint8Array, userPw: string, ownerPw: string) {
  const up = pwBytes(userPw), op = pwBytes(ownerPw);
  const zero = new Uint8Array(16);
  const uvs = random(8), uks = random(8);
  const U = cat(await hashR6(up, uvs, new Uint8Array(0)), uvs, uks);
  const UE = await aesCbcNoPad(await hashR6(up, uks, new Uint8Array(0)), zero, fileKey);
  const ovs = random(8), oks = random(8);
  const O = cat(await hashR6(op, ovs, U), ovs, oks);
  const OE = await aesCbcNoPad(await hashR6(op, oks, U), zero, fileKey);
  return { U, UE, O, OE };
}

/** WordArray do crypto-js (usado dentro do pdf-lib) → bytes. */
function wordsToBytes(wa: { words: number[]; sigBytes: number }): Uint8Array {
  const out = new Uint8Array(wa.sigBytes);
  for (let i = 0; i < wa.sigBytes; i++) out[i] = (wa.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
  return out;
}

type EncryptFn = (b: Uint8Array) => Uint8Array;
/** Cifra todas as strings dos objetos indiretos (menos o próprio /Encrypt) com a função AES do pdf-lib. */
function encryptStrings(doc: PDFDocument, fnFor: (ref: PDFRef) => EncryptFn, skip: PDFRef) {
  const walk = (o: PDFObject, fn: EncryptFn): PDFObject | undefined => {
    if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(toHex(fn(o.asBytes())));
    const dict = o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined;
    if (dict) { for (const [k, v] of dict.entries()) { const n = walk(v, fn); if (n) dict.set(k, n); } }
    else if (o instanceof PDFArray) { for (let i = 0; i < o.size(); i++) { const n = walk(o.get(i), fn); if (n) o.set(i, n); } }
    return undefined;
  };
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (ref === skip) continue;
    // A-05: IV novo para CADA string (o pdf-lib sorteia um IV por chamada de getEncryptFn e o reaproveita na função
    // devolvida); com um IV por objeto, duas strings do mesmo objeto com o mesmo começo dariam o mesmo 1º bloco.
    const fn: EncryptFn = b => fnFor(ref)(b);
    const n = walk(obj, fn);
    if (n) doc.context.assign(ref, n); // objeto indireto que é só uma string
  }
}

/** Senha do dono aleatória (24 caracteres ASCII), quando o usuário não informa. Ninguém precisa dela: só dá controle total. */
function randomOwnerPassword(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(random(24), b => abc[b % abc.length]).join('');
}

/** Bytes → WordArray do crypto-js, no lugar (mesmo objeto que o pdf-lib usa para cifrar). */
function setWords(wa: { words: number[]; sigBytes: number }, b: Uint8Array) {
  const words: number[] = [];
  for (let i = 0; i < b.length; i += 4) words.push(((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) | 0);
  wa.words = words; wa.sigBytes = b.length;
}

/**
 * Como cifrar a saída:
 * - 'new': AES-256 R6 com senhas conhecidas (e, se dado, o /P a manter);
 * - 'keep' (D36, R5/R6): a MESMA chave do arquivo e as MESMAS entradas /O /U /OE /UE e /P do original: as duas
 *   senhas originais continuam valendo sem que o app precise conhecê-las.
 */
export type CipherPlan =
  | { mode: 'new'; user: string; owner: string; P?: number }
  | { mode: 'keep'; fileKey: Uint8Array; dict: CipherDict; check: { pw: string; kind: 'user' | 'owner' } };

const SELF_CHECK_FAIL = 'A conferência da senha no arquivo gerado falhou. Nada foi salvo: o arquivo original continua como estava.';

/**
 * A-01: autoverificação ANTES de devolver os bytes para gravar. Relê o /Encrypt da saída e confere cada senha
 * esperada (de usuário e, se houver, de dono) com o mesmo código que abre os arquivos, exige a mesma chave de
 * arquivo usada para cifrar e decifra o documento inteiro com o pdf-lib. Qualquer falha vira erro em português e
 * nenhum byte sai do worker, então o chamador não sobrescreve nada.
 */
export async function selfCheck(out: Uint8Array, expected: { pw: string; kind: 'user' | 'owner' }[], fileKey: Uint8Array, R: number): Promise<void> {
  let ok = false;
  try {
    const raw = await PDFDocument.load(out, { ignoreEncryption: true, updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
    const d = raw.context.lookup(raw.context.trailerInfo.Encrypt);
    if (d instanceof PDFDict) {
      const c = readCipherDict(raw.context, d);
      ok = c.V === 5 && c.R === R;
      for (const e of expected) {
        if (!ok) break;
        const r = await checkPassword(c, e.pw);
        ok = !!r && r.kind === e.kind && r.fileKey.length === fileKey.length && same(r.fileKey, fileKey);
      }
      if (ok) {
        const dec = await PDFDocument.load(out, { password: expected[0].pw, updateMetadata: false } as Parameters<typeof PDFDocument.load>[1]);
        ok = dec.getPageCount() > 0;
      }
    }
  } catch { ok = false; }
  if (!ok) throw new Error(SELF_CHECK_FAIL);
}

/**
 * Cifra um documento já aberto com AES-256 (V5) e devolve os bytes. Sempre saneia antes (D29). Não valida as
 * regras de senha nova (isso é do protectImpl).
 */
async function encryptWith(doc: PDFDocument, plan: CipherPlan): Promise<Uint8Array> {
  stripActive(doc);
  const old = doc.context.trailerInfo.Encrypt;
  if (old instanceof PDFRef) doc.context.delete(old); // dicionário de cifra antigo (o arquivo já foi decifrado ao abrir)
  // "1.7ext3" faz o pdf-lib escolher V5 (AES-256). O cabeçalho gravado continua %PDF-1.7.
  doc.context.header = PDFHeader.forVersion(1, '7ext3' as unknown as number);
  // as entradas de senha do pdf-lib (R5) são substituídas logo abaixo
  doc.encrypt({
    userPassword: 'r6', ownerPassword: 'r6-dono',
    permissions: { printing: 'highResolution', modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true },
  });
  const sec = (doc.context as unknown as { security?: { encryptionKey?: { words: number[]; sigBytes: number }; keyBits?: number; getEncryptFn(n: number, g: number): EncryptFn } }).security;
  const encRef = doc.context.trailerInfo.Encrypt;
  const dict = encRef ? doc.context.lookup(encRef) : undefined;
  if (!sec?.encryptionKey || sec.keyBits !== 256 || !(encRef instanceof PDFRef) || !(dict instanceof PDFDict) || dict.get(PDFName.of('V'))?.toString() !== '5') {
    throw new Error('Não foi possível aplicar a criptografia AES-256.');
  }
  const hex = (b: Uint8Array) => PDFHexString.of(toHex(b));
  let R = 6;
  let fileKeyUsed: Uint8Array;
  let expected: { pw: string; kind: 'user' | 'owner' }[];
  if (plan.mode === 'keep') {
    const c = plan.dict;
    if (c.V !== 5 || plan.fileKey.length !== 32) throw new Error('Não foi possível manter a proteção original deste PDF.');
    setWords(sec.encryptionKey, plan.fileKey); // o conteúdo passa a ser cifrado com a chave ORIGINAL do arquivo
    R = c.R;
    dict.set(PDFName.of('R'), PDFNumber.of(c.R));
    dict.set(PDFName.of('U'), hex(c.U)); dict.set(PDFName.of('UE'), hex(c.UE!));
    dict.set(PDFName.of('O'), hex(c.O)); dict.set(PDFName.of('OE'), hex(c.OE!));
    dict.set(PDFName.of('P'), PDFNumber.of(c.P));
    dict.set(PDFName.of('Perms'), hex(await permsEntry(plan.fileKey, c.P, true)));
    fileKeyUsed = plan.fileKey;
    expected = [plan.check];
  } else {
    const fileKey = wordsToBytes(sec.encryptionKey);
    fileKeyUsed = fileKey;
    expected = [{ pw: plan.user, kind: 'user' }];
    if (plan.owner !== plan.user) expected.push({ pw: plan.owner, kind: 'owner' });
    const e = await r6Entries(fileKey, plan.user, plan.owner);
    dict.set(PDFName.of('R'), PDFNumber.of(6));
    dict.set(PDFName.of('U'), hex(e.U)); dict.set(PDFName.of('UE'), hex(e.UE));
    dict.set(PDFName.of('O'), hex(e.O)); dict.set(PDFName.of('OE'), hex(e.OE));
    if (plan.P !== undefined) {
      dict.set(PDFName.of('P'), PDFNumber.of(plan.P));
      dict.set(PDFName.of('Perms'), hex(await permsEntry(fileKey, plan.P, true)));
    }
  }
  dict.delete(PDFName.of('EncryptMetadata')); // o pdf-lib cifra todos os streams, inclusive o XMP
  await doc.flush(); // fontes/imagens pendentes entram antes de cifrar as strings
  encryptStrings(doc, ref => sec.getEncryptFn(ref.objectNumber, ref.generationNumber), encRef);
  // declara a extensão da Adobe para AES-256 em PDF 1.7 (nível 8 = R6; nível 3 = R5, mantido só no 'keep')
  doc.catalog.set(PDFName.of('Extensions'), doc.context.obj({ ADBE: { BaseVersion: PDFName.of('1.7'), ExtensionLevel: R === 5 ? 3 : 8 } }));
  // sem object streams: com eles o pdf-lib 2.3 gera conteúdo cifrado ilegível
  const out = await doc.save({ useObjectStreams: false });
  await selfCheck(out, expected, fileKeyUsed, R);
  return out;
}

/** Cifra com AES-256 R6 e senhas novas (Proteger). A senha de usuário não pode ser vazia aqui. */
export async function encryptAndSave(doc: PDFDocument, userPassword: string, ownerPassword: string): Promise<Uint8Array> {
  if (!userPassword) throw new Error('Senha vazia: não foi possível proteger o PDF.');
  return encryptWith(doc, { mode: 'new', user: userPassword, owner: ownerPassword });
}

/**
 * Como regravar um PDF que era cifrado, a partir de como ele foi aberto (origem guardada pelo openSrc):
 * - D36/G89, R5/R6 → 'keep': mesma chave e mesmas entradas; as duas senhas originais continuam valendo (também no
 *   "só dono" aberto sem senha: a senha de dono do autor é preservada);
 * - D14: R2–R4 com senha de usuário vazia (PDF "só dono", aberto sem senha) → R6, usuário vazio, dono NOVO e
 *   aleatório (a de dono não é recuperável sem digitá-la), MESMO /P;
 * - D36, R2–R4 aberto com a senha de DONO → R6 com a senha de usuário recuperada (algoritmo 7) e a mesma de dono;
 * - R2–R4 aberto com a senha de USUÁRIO → R6 com a mesma senha de usuário; a de dono original não pode ser
 *   recuperada a partir dela, então vira a mesma de usuário (D9). Limitação relatada.
 * O /P do original é mantido (ajustado para o R6: bits fixos, e os bits 9–12 herdados no R2).
 */
export function planFor(o: EncOrigin): CipherPlan {
  const c = o.dict;
  const P = permsForR6(c.P, c.R);
  // G89 (DB-7): R5/R6 vai SEMPRE pelo 'keep', inclusive o "só dono" aberto sem senha: mesma chave e mesmas entradas,
  // então a senha de dono original (do autor) continua valendo e o /P fica igual. Antes ele ganhava um dono aleatório.
  if (c.V === 5) return { mode: 'keep', fileKey: o.fileKey, dict: c, check: { pw: o.typed, kind: o.kind } };
  if (o.kind === 'user' && (!o.userPw || o.userPw.length === 0)) return { mode: 'new', user: '', owner: randomOwnerPassword(), P };
  // A-01: a senha digitada vai como texto (gravada em UTF-8 no R6). Só a de usuário RECUPERADA pela de dono existe
  // apenas em bytes: é decodificada como PDFDocEncoding (norma; igual ao Latin-1 para letras com acento).
  const user = o.kind === 'user' ? o.typed : pdfDocDecode(o.userPw ?? new Uint8Array(0));
  const owner = o.kind === 'owner' ? o.typed : user;
  return { mode: 'new', user, owner, P };
}

/**
 * Ponto ÚNICO de gravação das saídas que vêm de um PDF aberto pelo openSrc (editar, organizar, dividir, comprimir):
 * saneia (D29) e, se o original era cifrado, recifra conforme planFor (D14/D36). Arquivo sem cifra sai sem cifra.
 * `password` fica na assinatura por compatibilidade: quem decide é a origem guardada na abertura.
 */
export async function saveKeepingPassword(doc: PDFDocument, _password: string | undefined, plain: () => Promise<Uint8Array>): Promise<Uint8Array> {
  stripActive(doc);
  const o = encOrigin(doc);
  if (!o) return plain();
  return encryptWith(doc, planFor(o));
}

export async function protectImpl(bytes: Uint8Array, p: ProtectOpts, o: ApplyOpts = {}): Promise<Uint8Array> {
  const userPassword = p?.userPassword ?? '';
  // núcleo: regra técnica (a política de 6 caracteres, G45, é da tela; testes antigos usam senhas de 5)
  const bad = passwordTechProblem(userPassword);
  if (bad) throw new Error(bad);
  if (p.ownerPassword) { const ob = passwordTechProblem(p.ownerPassword); if (ob) throw new Error(`Senha do dono: ${ob}`); }
  const ownerPassword = p.ownerPassword ? p.ownerPassword : randomOwnerPassword();
  const doc: PDFDocument = await openSrc(bytes, o.password);
  return encryptAndSave(doc, userPassword, ownerPassword);
}
