/**
 * Abertura de PDFs no pdf.js, sempre com as mesmas opções de segurança:
 * - cMaps e fontes padrão LOCAIS (public/vendor/pdfjs/, copiados por scripts/copy-assets.mjs): nada vem da rede;
 * - sem XFA (enableXfa: false), sem eval (isEvalSupported: false), sem scripts (enableScripting NUNCA é usado);
 * - imagens gigantes recusadas (maxImageSize) para não estourar a memória do WebView.
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist';
export { TextLayer, AnnotationMode } from 'pdfjs-dist';

export class NeedPasswordError extends Error { wrong: boolean; constructor(wrong: boolean) { super(wrong ? 'Senha incorreta' : 'PDF protegido por senha'); this.wrong = wrong; } }

/** URL absoluta de um asset local (respeita o base './' do Vite e o esquema https://localhost do Capacitor). */
const local = (p: string) => new URL(p, document.baseURI).href;

/** Opções fixas do getDocument (exportadas só para conferência/testes). */
export function pdfOptions() {
  return {
    cMapUrl: local('vendor/pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: local('vendor/pdfjs/standard_fonts/'),
    enableXfa: false,
    isEvalSupported: false,
    maxImageSize: 40_000_000,
  } as const;
}

/** Abre no worker. Passa uma CÓPIA dos bytes (o pdf.js transfere o buffer e o original ficaria vazio). */
export async function loadPdf(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  try {
    return await pdfjs.getDocument({ data: bytes.slice(), password, ...pdfOptions() }).promise;
  } catch (e: unknown) {
    const err = e as { name?: string; code?: number };
    if (err?.name === 'PasswordException') throw new NeedPasswordError(err.code === 2);
    if (err?.name === 'InvalidPDFException') throw new Error('Este arquivo não é um PDF válido ou está corrompido.');
    throw e;
  }
}

/**
 * Abre num pdf.js ISOLADO (worker próprio) para as miniaturas automáticas (F1): `destroy()` mata o worker e com ele
 * qualquer parse pendurado. Os bytes são TRANSFERIDOS (sem cópia: quem chama não usa mais). Nunca tenta senha:
 * PDF com senha de usuário rejeita com NeedPasswordError ('só dono' abre normalmente).
 */
export async function openIsolated(bytes: Uint8Array): Promise<{ pdf: PDFDocumentProxy | null; destroy(): Promise<void>; promise: Promise<PDFDocumentProxy> }> {
  const worker = new pdfjs.PDFWorker();
  const task = pdfjs.getDocument({ data: bytes, worker, ...pdfOptions() });
  let pdf: PDFDocumentProxy | null = null;
  const destroy = async () => { try { await task.destroy(); } catch { /* já destruído */ } try { worker.destroy(); } catch { /* idem */ } };
  const promise = task.promise.then(p => (pdf = p), (e: unknown) => {
    const err = e as { name?: string; code?: number };
    if (err?.name === 'PasswordException') throw new NeedPasswordError(err.code === 2);
    throw e;
  });
  return { get pdf() { return pdf; }, destroy, promise };
}

/** O PDF traz formulário XFA (formato antigo da Adobe)? Não renderizamos XFA: o app avisa. */
export async function hasXfa(pdf: PDFDocumentProxy): Promise<boolean> {
  try {
    const { info } = await pdf.getMetadata();
    return !!(info as { IsXFAPresent?: boolean } | undefined)?.IsXFAPresent;
  } catch { return false; }
}
export const XFA_WARNING = 'Este formulário usa um formato antigo (XFA) e pode não aparecer por completo.';
