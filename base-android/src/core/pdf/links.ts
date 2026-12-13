/**
 * Links seguros. Puro: roda no node em tests/outline.test.ts.
 * Não usamos o AnnotationLayer do pdf.js: lemos só as anotações /Link com page.getAnnotations() e o app
 * desenha botões próprios. Nada do PDF é executado (JavaScript, /Launch, /SubmitForm etc. são ignorados).
 * - Destino interno (dest ou ação nomeada) → vai para a página.
 * - URL externa → só http:, https: e mailto:, e só depois de um diálogo que mostra a URL inteira.
 *   javascript:, file:, intent:, content:, data: e qualquer outro esquema são bloqueados.
 */
import type { Rect } from '../edit/ops';

export type UrlCheck = { ok: true; href: string; scheme: 'http' | 'https' | 'mailto'; host: string } | { ok: false; reason: string };

/** Origem do próprio app (no Capacitor Android é https://localhost); vazia no node. */
function appOrigin(): string {
  try { return typeof location !== 'undefined' && /^https?:$/.test(location.protocol) ? location.origin : ''; } catch { return ''; }
}

/**
 * G33: endereços do próprio aparelho ou do app. Um link para https://localhost/_capacitor_file_/... abriria arquivos
 * internos do app na origem dele; 127.x, ::1, 0.0.0.0 e *.localhost alcançam serviços locais do PC.
 * O WHATWG URL já normaliza IPv4 em formatos estranhos (0x7f.1, 2130706433, 127.1) para a forma decimal.
 */
function isLocalHost(u: URL): boolean {
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(h) || h === '0.0.0.0') return true;
  if (h.startsWith('[')) {
    const v6 = h.slice(1, -1);
    if (v6 === '::1' || v6 === '::' || /^::ffff:(7f[0-9a-f]{2}:|0:0\b)/.test(v6) || /^::ffff:127\./.test(v6)) return true;
  }
  const own = appOrigin();
  return !!own && u.origin === own;
}

/** Valida uma URL vinda do PDF. Devolve a forma canônica (host em punycode: mostra o domínio de verdade). */
export function classifyUrl(raw: string): UrlCheck {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, '').trim();   // "java\nscript:" vira "javascript:" (e é bloqueado)
  if (!s) return { ok: false, reason: 'Link vazio.' };
  let u: URL;
  try { u = new URL(s); } catch {
    if (/^www\./i.test(s)) return classifyUrl(`https://${s}`);
    return { ok: false, reason: 'Endereço inválido.' };
  }
  const p = u.protocol.toLowerCase();
  if (p === 'http:' || p === 'https:') {
    if (!u.hostname) return { ok: false, reason: 'Endereço inválido.' };
    if (u.username || u.password) return { ok: false, reason: 'O link tem usuário ou senha embutidos, um truque comum de golpe.' };
    if (isLocalHost(u)) return { ok: false, reason: 'O link aponta para este dispositivo ou para dentro do app e foi bloqueado por segurança.' };
    return { ok: true, href: u.href, scheme: p === 'https:' ? 'https' : 'http', host: u.hostname };
  }
  if (p === 'mailto:') return { ok: true, href: u.href, scheme: 'mailto', host: decodeURIComponent(u.pathname).split('?')[0] };
  return { ok: false, reason: `Links do tipo "${p.replace(/:$/, '').slice(0, 20)}" são bloqueados por segurança.` };
}

export type LinkAction =
  | { kind: 'dest'; dest: unknown }                         // resolver com resolveDest (outline.ts)
  | { kind: 'named'; action: 'NextPage' | 'PrevPage' | 'FirstPage' | 'LastPage' }
  | { kind: 'url'; url: string };                            // validar com classifyUrl ao clicar
export interface PageLink { rect: Rect; action: LinkAction; id: string }

const NAMED = new Set(['NextPage', 'PrevPage', 'FirstPage', 'LastPage']);

/** G40: teto de links por página (um PDF com 50 mil links criaria 50 mil botões na página). */
export const MAX_LINKS_PER_PAGE = 500;

/** Converte o resultado de page.getAnnotations() nos links que o app sabe tratar com segurança (no máximo MAX_LINKS_PER_PAGE). */
export function extractLinks(annots: unknown[]): PageLink[] {
  const out: PageLink[] = [];
  if (!Array.isArray(annots)) return out;
  for (const a of annots) {
    if (out.length >= MAX_LINKS_PER_PAGE) break;
    const o = a as { subtype?: string; rect?: number[]; dest?: unknown; action?: unknown; url?: unknown; unsafeUrl?: unknown; id?: unknown };
    if (o?.subtype !== 'Link' || !Array.isArray(o.rect) || o.rect.length !== 4) continue;
    const [x0, y0, x1, y1] = o.rect.map(Number);
    if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
    const rect: Rect = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    if (rect[2] - rect[0] < 1 || rect[3] - rect[1] < 1) continue;
    let action: LinkAction | null = null;
    if (o.dest != null) action = { kind: 'dest', dest: o.dest };
    else if (typeof o.action === 'string' && NAMED.has(o.action)) action = { kind: 'named', action: o.action as 'NextPage' };
    else if (typeof o.unsafeUrl === 'string' || typeof o.url === 'string') action = { kind: 'url', url: String(o.unsafeUrl ?? o.url) };
    if (action) out.push({ rect, action, id: String(o.id ?? out.length) });
  }
  return out;
}

/** Página de destino de uma ação nomeada. */
export function namedTarget(action: 'NextPage' | 'PrevPage' | 'FirstPage' | 'LastPage', current: number, numPages: number): number {
  const t = action === 'NextPage' ? current + 1 : action === 'PrevPage' ? current - 1 : action === 'FirstPage' ? 0 : numPages - 1;
  return Math.min(numPages - 1, Math.max(0, t));
}
