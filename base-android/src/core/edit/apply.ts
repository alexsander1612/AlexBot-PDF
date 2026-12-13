/**
 * Núcleo puro de edição (roda no Web Worker e também no node, nos testes).
 * Carrega o PDF com @cantoo/pdf-lib e despacha cada op para o handler do seu `kind`.
 * Os imports relativos levam ".ts" para o node conseguir rodar os testes sem bundler.
 */
import type { PDFDocument, PDFFont } from '@cantoo/pdf-lib';
import type { ApplyOpts, EditOp } from './ops.ts';
import { annotHandlers } from './handlers/annot.ts';
import { formHandlers, finalizeForms } from './handlers/form.ts';
import { saveKeepingPassword } from './handlers/security.ts';
import { openSrc } from './handlers/source.ts';
import { fontFor } from './fonts.ts';

/** Carrega a fonte embutida de um texto no documento. Padrão: fontFor (fonts.ts); o teste troca por uma que falha. */
export type CarregadorFonte = (doc: PDFDocument, text: string) => Promise<PDFFont>;

/**
 * Contexto de uma gravação. `avisos` junta os códigos de aviso (avisos.ts) para a interface mostrar;
 * `fontFor` é o carregador de fonte (injetável só para o teste).
 */
export interface ApplyCtx { opts: ApplyOpts; now: Date; avisos: Set<string>; fontFor: CarregadorFonte }

/** Resultado da gravação com avisos: os bytes do PDF e a lista de códigos (sem repetição). */
export interface ResultadoEdicao { bytes: Uint8Array; avisos: string[] }
/** A op de um kind (funciona também quando o membro da união tem kind múltiplo, como highlight|underline|strike). */
export type OpOf<K extends EditOp['kind']> = EditOp extends infer E ? (E extends { kind: infer EK } ? (K extends EK ? E & { kind: K } : never) : never) : never;
export type Handler<K extends EditOp['kind'] = EditOp['kind']> = (doc: PDFDocument, op: OpOf<K>, ctx: ApplyCtx) => void | Promise<void>;
export type HandlerMap = { [K in EditOp['kind']]?: Handler<K> };

export const handlers: HandlerMap = { ...annotHandlers, ...formHandlers };

/**
 * Abre para editar (D14/D21/D24): mesmo caminho das ferramentas (openSrc). Recusa bomba de descompressão antes de
 * qualquer parser; nunca ignora a cifra: sem senha tenta a vazia (PDF "só dono") e, se o arquivo tiver senha de
 * usuário, recusa em português (T2). A origem da cifra fica guardada para a gravação (D14/D36).
 */
export async function loadForEdit(bytes: Uint8Array, password?: string): Promise<PDFDocument> {
  return openSrc(bytes, password);
}

/**
 * Grava as edições e devolve também os avisos (ex.: fonte trocada num texto livre).
 * `deps` é só para o teste: troca o carregador de fonte por um que falha. Nunca vai pelo worker (função não atravessa).
 */
export async function applyEditsDetalhadoImpl(
  bytes: Uint8Array, ops: EditOp[], opts: ApplyOpts = {}, deps: { fontFor?: CarregadorFonte } = {},
): Promise<ResultadoEdicao> {
  const doc = await loadForEdit(bytes, opts.password);
  const ctx: ApplyCtx = { opts, now: new Date(), avisos: new Set(), fontFor: deps.fontFor ?? fontFor };
  for (const op of ops) {
    const h = handlers[op.kind] as Handler | undefined;
    if (!h) throw new Error(`Tipo de alteração não suportado: ${op.kind}`);
    // T3: só inteiros na faixa; formValue usa pageIndex -1 (o campo é achado pelo nome)
    const pi = (op as { pageIndex: unknown }).pageIndex;
    const okPage = op.kind === 'formValue' ? pi === -1 || (Number.isInteger(pi) && (pi as number) >= 0 && (pi as number) < doc.getPageCount())
      : Number.isInteger(pi) && (pi as number) >= 0 && (pi as number) < doc.getPageCount();
    if (!okPage) throw new Error(`A página ${Number.isFinite(pi as number) ? (pi as number) + 1 : String(pi)} não existe neste PDF.`);
    await h(doc, op, ctx);
  }
  await finalizeForms(doc, ctx);
  // D29 + D14/D36: saneia e, se o original era cifrado, recifra mantendo a proteção (ponto único de gravação)
  const out = await saveKeepingPassword(doc, opts.password, () => doc.save({ useObjectStreams: false }));
  return { bytes: out, avisos: [...ctx.avisos] };
}

/** Contrato antigo (só os bytes), para quem não mostra avisos: o worker e os testes de antes continuam iguais. */
export async function applyEditsImpl(bytes: Uint8Array, ops: EditOp[], opts: ApplyOpts = {}): Promise<Uint8Array> {
  return (await applyEditsDetalhadoImpl(bytes, ops, opts)).bytes;
}

/** M5: traduz só erros do parser do PDF; o resto vira mensagem genérica em português (ver errors.ts). */
export { ptError, toUserError } from './errors.ts';

// Funções de páginas e arquivos (WP4). Reexportadas aqui para o worker e os testes.
export { reorganizeImpl } from './handlers/pages.ts';
export { mergeImpl } from './handlers/merge.ts';
export { compressImpl } from './handlers/compress.ts';
export { protectImpl } from './handlers/security.ts';
export { imagesToPdfImpl } from './handlers/images.ts';
export { passwordKindImpl, assessBomb } from './handlers/source.ts';
