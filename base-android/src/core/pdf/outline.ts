/**
 * Sumário (marcadores) do PDF e resolução de destinos (S08). Puro: roda no node em tests/outline.test.ts.
 * Destinos podem ser um nome (procurado em /Dests ou /Names) ou um array [página, /XYZ, esquerda, topo, zoom];
 * a página pode vir como referência {num, gen} ou como número (destinos "remotos" mal formados).
 */
import type { Pt } from '../edit/ops';

type RefLike = { num: number; gen: number };
export interface OutlinePdfLike {
  numPages: number;
  getOutline(): Promise<unknown[] | null>;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: RefLike): Promise<number>;
}

export interface DestTarget { pageIndex: number; at?: Pt }
export interface OutlineNode {
  title: string;
  /** destino interno resolvido (null = sem destino ou inválido) */
  target: DestTarget | null;
  /** URL externa do marcador (validar com classifyUrl antes de qualquer coisa) */
  url?: string;
  children: OutlineNode[];
}

const isRef = (x: unknown): x is RefLike => !!x && typeof x === 'object' && typeof (x as RefLike).num === 'number' && typeof (x as RefLike).gen === 'number';
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Resolve um destino (nome ou array explícito) para o índice da página (0-based) e, se houver, o ponto. */
export async function resolveDest(pdf: OutlinePdfLike, dest: unknown): Promise<DestTarget | null> {
  try {
    let arr = dest;
    if (typeof arr === 'string') arr = await pdf.getDestination(arr);
    if (!Array.isArray(arr) || !arr.length) return null;
    const [page, kind, ...args] = arr as unknown[];
    let pageIndex: number;
    if (isRef(page)) pageIndex = await pdf.getPageIndex(page);
    else if (Number.isInteger(page)) pageIndex = page as number;
    else return null;
    if (pageIndex < 0 || pageIndex >= pdf.numPages) return null;
    const name = (kind as { name?: string } | undefined)?.name;
    let at: Pt | undefined;
    if (name === 'XYZ') { const x = num(args[0]), y = num(args[1]); if (y !== null) at = [x ?? 0, y]; }
    else if (name === 'FitH' || name === 'FitBH') { const y = num(args[0]); if (y !== null) at = [0, y]; }
    else if (name === 'FitR') { const x = num(args[0]), y = num(args[3]); if (x !== null && y !== null) at = [x, y]; }
    return at ? { pageIndex, at } : { pageIndex };
  } catch { return null; }
}

/**
 * G41: texto vindo do PDF para mostrar na tela. Tira controles C0/C1 (viram espaço) e as marcas invisíveis de direção
 * (bidi: U+200E/F, U+202A-202E, U+2066-2069, U+061C), que permitem disfarces como "fdp.exe" aparecer como "exe.pdf".
 */
export function cleanPdfText(s: unknown, max = 500): string {
  return (typeof s === 'string' ? s : '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Limites contra sumários maliciosos (G42). Ciclos já são tratados no pdf.js; aqui tamanho e tempo. */
export const MAX_NODES = 2000, MAX_DEPTH = 32;
/** Tempo máximo para o pdf.js entregar o sumário e para resolver os destinos (depois disso, sem destino). */
export const OUTLINE_TIMEOUT_MS = 8000;

/** Promessa com prazo: rejeita com 'tempo' se não resolver a tempo (o pdf.js pode nunca responder num sumário hostil). */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('tempo')), ms); })])
    .finally(() => clearTimeout(t));
}

/** Sumário com destinos resolvidos. Lista vazia = o PDF não tem sumário. */
export async function loadOutline(pdf: OutlinePdfLike, timeoutMs = OUTLINE_TIMEOUT_MS): Promise<OutlineNode[]> {
  const deadline = Date.now() + timeoutMs;
  let raw: unknown[] | null = null;
  try { raw = await withTimeout(pdf.getOutline(), timeoutMs); } catch { return []; }
  let count = 0;
  /** Destino com o tempo que sobrou; esgotado o prazo, os itens seguintes ficam sem destino (o título continua). */
  const target = async (dest: unknown): Promise<DestTarget | null> => {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    try { return await withTimeout(resolveDest(pdf, dest), left); } catch { return null; }
  };
  const walk = async (items: unknown[], depth: number): Promise<OutlineNode[]> => {
    const out: OutlineNode[] = [];
    for (const it of items) {
      if (++count > MAX_NODES || depth > MAX_DEPTH) break;
      const o = it as { title?: unknown; dest?: unknown; url?: unknown; unsafeUrl?: unknown; items?: unknown[] };
      const title = cleanPdfText(o.title) || 'Sem título';
      const url = typeof o.url === 'string' ? o.url : typeof o.unsafeUrl === 'string' ? o.unsafeUrl : undefined;
      out.push({
        title,
        target: o.dest != null ? await target(o.dest) : null,
        ...(url ? { url } : {}),
        children: Array.isArray(o.items) && o.items.length && depth < MAX_DEPTH ? await walk(o.items, depth + 1) : [],
      });
    }
    return out;
  };
  return raw && raw.length ? walk(raw, 0) : [];
}
