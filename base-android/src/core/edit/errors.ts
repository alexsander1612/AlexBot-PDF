/**
 * Mensagens de erro para a pessoa (M5 do Otto). Dono: WP4 (Tito).
 * - Erro NOSSO, já em português: passa como está.
 * - Erro do parser/decodificador/cifra do pdf-lib (arquivo ruim): traduzido para uma frase fixa em português.
 * - Qualquer outro erro (TypeError, RangeError, erro em inglês desconhecido...) é provavelmente um defeito do app:
 *   vira uma mensagem genérica em português, SEM o texto original (que pode trazer conteúdo do PDF), e o erro
 *   original fica em `cause` no objeto devolvido por toUserError, para depuração. Antes, todo TypeError virava
 *   "não é um PDF válido" e escondia os nossos bugs atrás de um "arquivo corrompido".
 */
import {
  CorruptPageTreeError, EncryptedPDFError, InvalidPDFDateStringError, MissingCatalogError, NumberParsingError,
  PDFArrayIsNotRectangleError, PDFParsingError, UnexpectedObjectTypeError, UnrecognizedStreamTypeError, UnsupportedEncodingError,
} from '@cantoo/pdf-lib';

export const MSG_INVALID = 'Este arquivo não é um PDF válido ou está corrompido.';
export const MSG_PROTECTED = 'Este PDF está protegido. Abra com a senha para poder alterá-lo.';
export const MSG_UNSUPPORTED_CRYPT = 'Este PDF usa um tipo de proteção que o app não consegue abrir para edição.';
export const MSG_GENERIC = 'Não foi possível concluir a operação por um erro interno do app. O arquivo original não foi alterado.';

/** Classes de erro que o pdf-lib lança ao LER um PDF malformado (estrutura, objetos, filtros). */
const PARSER_ERRORS: (abstract new (...a: never[]) => Error)[] = [
  PDFParsingError, UnexpectedObjectTypeError, UnsupportedEncodingError, MissingCatalogError, CorruptPageTreeError,
  NumberParsingError, UnrecognizedStreamTypeError, InvalidPDFDateStringError, PDFArrayIsNotRectangleError,
];
/** Mensagens (em inglês) de erros simples que o pdf-lib lança nos decodificadores e no parser. */
const PARSER_TEXT = /flate stream|failed to parse|invalid pdf|no pdf header|expected instance|bad (block|encoding|fcheck)|invalid header|unknown compression/i;
const CRYPT_TEXT = /unknown encryption method|unsupported encryption|unknown crypto method/i;
/** Marca das nossas mensagens: português (acentos ou palavras sem acento usadas por elas). */
const PT_TEXT = /[ãõçáéíóúâêôàü]|\b(senha|arquivo|nenhuma|marca|escolha)\b/i;

function classify(e: unknown): string {
  const err = e instanceof Error ? e : undefined;
  const msg = err?.message ?? (typeof e === 'string' ? e : '');
  // erro nosso: Error simples (não subclasse do pdf-lib nem TypeError/RangeError) com texto em português
  if (err && Object.getPrototypeOf(err) === Error.prototype && PT_TEXT.test(msg)) return msg;
  if (err instanceof EncryptedPDFError || /\bis encrypted\b|encrypt/i.test(msg)) return MSG_PROTECTED;
  if (err && CRYPT_TEXT.test(msg)) return MSG_UNSUPPORTED_CRYPT;
  if (err && Object.getPrototypeOf(err) === Error.prototype && /password/i.test(msg)) return 'Senha incorreta.';
  if (err && PARSER_ERRORS.some(C => err instanceof C)) return MSG_INVALID;
  if (err && !(err instanceof TypeError) && !(err instanceof RangeError) && PARSER_TEXT.test(msg)) return MSG_INVALID;
  return MSG_GENERIC;
}

/** Erro para mostrar à pessoa (mensagem em português) com o erro original em `cause`. */
export function toUserError(e: unknown): Error {
  const out = new Error(classify(e));
  (out as Error & { cause?: unknown }).cause = e;
  return out;
}

/** Só a mensagem em português (é o que o worker devolve para a interface). */
export function ptError(e: unknown): string {
  return classify(e);
}
