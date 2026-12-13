/** Worker de edição: recebe {id, fn, args}, responde {id, ok, out | error}. O resultado volta transferido. */
import { applyEditsImpl, applyEditsDetalhadoImpl, reorganizeImpl, mergeImpl, compressImpl, protectImpl, imagesToPdfImpl, passwordKindImpl, ptError, type ResultadoEdicao } from './apply.ts';

// applyEditsAvisos: mesma gravação, mas devolve também os avisos (ResultadoEdicao); o worker separa os bytes (transferidos) dos avisos
const impls = {
  applyEdits: applyEditsImpl,
  applyEditsAvisos: applyEditsDetalhadoImpl,
  reorganize: reorganizeImpl,
  mergePdfs: mergeImpl,
  compressPdf: compressImpl,
  protectPdf: protectImpl,
  imagesToPdf: imagesToPdfImpl,
  passwordKind: passwordKindImpl, // D20: devolve 'none' | 'user' | 'owner' (não bytes)
} as const;
export type EditFn = keyof typeof impls;
export interface EditRequest { id: number; fn: EditFn; args: unknown[] }
/** Resposta ok: `out` é o resultado; `avisos` só vem nas funções com aviso (applyEditsAvisos). */
export type EditResponse = { id: number; ok: true; out: Uint8Array | string; avisos?: string[] } | { id: number; ok: false; error: string };

// tipo mínimo do escopo do worker (a lib "webworker" conflita com a DOM no mesmo tsconfig)
const scope = self as unknown as { onmessage: ((e: MessageEvent<EditRequest>) => void) | null; postMessage(m: EditResponse, t?: Transferable[]): void };
scope.onmessage = async (e: MessageEvent<EditRequest>) => {
  const { id, fn, args } = e.data;
  try {
    const impl = impls[fn] as (...a: unknown[]) => Promise<Uint8Array | string | ResultadoEdicao>;
    if (!impl) throw new Error(`Função desconhecida: ${fn}`);
    const res = await impl(...args);
    if (typeof res === 'object' && res !== null && 'avisos' in res) {
      // com avisos: os bytes vão transferidos (sem cópia) e a lista vai junto
      scope.postMessage({ id, ok: true, out: res.bytes, avisos: res.avisos } satisfies EditResponse, [res.bytes.buffer]);
    } else {
      const out = res as Uint8Array | string;
      scope.postMessage({ id, ok: true, out } satisfies EditResponse, out instanceof Uint8Array ? [out.buffer] : []);
    }
  } catch (err) {
    scope.postMessage({ id, ok: false, error: ptError(err) } satisfies EditResponse);
  }
};
