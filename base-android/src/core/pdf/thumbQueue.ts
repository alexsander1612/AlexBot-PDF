/**
 * Motor das miniaturas automáticas da lista e da pré-visualização (F1, travas da DB-3 e da D58). Puro: o acesso ao
 * banco, aos ajustes, ao arquivo e ao pdf.js entra por `ThumbDeps` (no app: ./thumbAuto.ts; nos testes: falsos).
 *
 * Travas (a lista desenharia sozinha PDFs que o usuário nunca abriu, inclusive hostis vindos de Downloads):
 * - só arquivos até THUMB_MAX_BYTES (50 MB); acima = estado 'grande', sem ler o arquivo;
 * - UM arquivo por vez, numa fila em segundo plano, com prioridade para o pedido mais recente (o item que está na tela);
 * - tempo-limite por arquivo (10 s): estourou = o pdf.js daquele arquivo é destruído (worker próprio) e fica 'falhou';
 * - marca persistente: 'tentando' é GRAVADO antes de abrir o arquivo; se o WebView cair no meio, na próxima abertura
 *   do app a marca vira 'falhou' e aquele arquivo nunca mais é tentado (até mudar de tamanho/data: o core/files apaga);
 * - PDF com senha de usuário = 'senha' (cadeado), sem tentar nenhuma senha (G07). 'Só dono' abre sem senha e ganha
 *   miniatura (D58);
 * - página com tamanho absurdo = 'falhou' sem desenhar (CV8, thumbCanvasSize em ./thumbs.ts);
 * - opção em Ajustes (thumbsAuto): desligada = 'desligado' e nada é lido. A pré-visualização é pedida pelo usuário
 *   (toque) e não depende dessa opção, mas respeita todas as outras travas.
 */

export type ThumbState = 'tentando' | 'falhou' | 'senha' | 'grande';
export type ThumbResult =
  | { tipo: 'ok'; url: string }
  /** 'desligado' também quando as automáticas estão paradas depois de uma queda (S-B3b: miniaturasPausadas() diz qual) */
  | { tipo: 'senha' } | { tipo: 'grande' } | { tipo: 'falhou' } | { tipo: 'desligado' }
  /** o arquivo não está mais disponível (ex.: escolhido antes de o app reiniciar): não é falha de leitura, não fica marcado */
  | { tipo: 'indisponivel' };
export type PreviewResult =
  | { tipo: 'ok'; urls: string[] }
  | { tipo: 'senha' } | { tipo: 'grande' } | { tipo: 'falhou' };

export interface ThumbDoc {
  id: string; uri: string; sizeBytes?: number; missing?: boolean;
  thumbDataUrl?: string; thumbState?: ThumbState;
}
export interface ThumbDeps {
  getDoc(id: string): Promise<ThumbDoc | undefined>;
  /** grava só os campos dados; valor undefined apaga o campo (como o update do Dexie) */
  update(id: string, patch: { thumbDataUrl?: string; thumbState?: ThumbState }): Promise<unknown>;
  /** docs com thumbState 'tentando' (sobras de uma queda do app) */
  interrupted(): Promise<string[]>;
  enabled(): Promise<boolean>;
  /**
   * S-B10: lê com o teto de quem chama, conferido no tamanho REAL na hora (stat/File.size, não o da última varredura),
   * e para a leitura de verdade no abort. Acima do teto rejeita com um erro de name 'TooBigError'.
   */
  readBytes(uri: string, o: { maxBytes: number; signal: AbortSignal }): Promise<Uint8Array>;
  /**
   * Abre os bytes num pdf.js PRÓPRIO e desenha as primeiras `pages` páginas com `width` px. 'senha' = pede senha de
   * usuário. Ao abortar o `signal`, tem de destruir o documento e o worker na hora.
   */
  render(bytes: Uint8Array, width: number, pages: number, signal: AbortSignal): Promise<string[] | 'senha'>;
  maxBytes?: number;
  timeoutMs?: number;
  /** S-B3b: registro das quedas (no app: localStorage). Sem ele, a pausa vale só para a sessão. */
  breaker?: { read(): BreakerRecord | null; write(r: BreakerRecord): void };
  now?: () => number;
}
export interface BreakerRecord { n: number; at: number }
/** O-5: resposta do "Mostrar miniaturas"; recusado traz o motivo em pt-BR para a tela avisar. */
export type RetomarResult = { ok: true } | { ok: false; motivo: string };
export const RETOMAR_MOTIVO = Object.freeze({
  banco: 'Não foi possível ler a lista de miniaturas agora. Tente de novo daqui a pouco.',
  pendente: 'Ainda há um arquivo marcado como problemático sendo resolvido. Tente de novo daqui a pouco.',
});
/** Duas quedas dentro desta janela = pausa até o usuário retomar. */
export const BREAKER_WINDOW_MS = 7 * 24 * 3600 * 1000;

export const THUMB_MAX_BYTES = 50 * 1024 * 1024;
export const THUMB_TIMEOUT_MS = 10_000;
/**
 * Largura da miniatura guardada: 320 px (antes 160). A grade mostra a página em ~148 CSS px, e em tela de 2x isso são
 * ~296 px de verdade: com 160 a página saía borrada e o texto ilegível (defeito de 11/12/2026). Miniaturas já guardadas
 * em 160 continuam valendo até o arquivo mudar.
 */
export const THUMB_WIDTH = 320;
export const PREVIEW_PAGES = 3, PREVIEW_WIDTH = 240;

/** S-B10: depois de um abort/tempo-limite, quanto a fila espera a leitura/desenho pararem antes de passar ao próximo. */
export const STOP_WAIT_MS = 30_000;
/** Erro do arquivo grande demais (TooBigError, vindo da leitura): vira estado 'grande', sem tentar de novo. */
const isTooBig = (e: unknown) => (e as { name?: string } | null)?.name === 'TooBigError';
/** Arquivo sumido (NaoDisponivel, de files/index.ts): vira 'indisponivel' na lista, não 'falhou' para sempre. */
const isUnavailable = (e: unknown) => (e as { name?: string } | null)?.name === 'NaoDisponivel';

/** Erro de cancelamento (AbortError) usado quando o pedido sai da fila ou o signal é abortado. */
const abortError = () => new DOMException('cancelado', 'AbortError');
export const isAbort = (e: unknown) => (e as { name?: string } | null)?.name === 'AbortError';

/** Pedido na fila: qual documento, se é miniatura ou prévia, quantas páginas e a largura; resolve ou rejeita a promessa de quem pediu. */
interface Job {
  docId: string; kind: 'thumb' | 'preview'; pages: number; width: number;
  signal?: AbortSignal;
  resolve(r: ThumbResult | PreviewResult): void; reject(e: unknown): void;
}

/**
 * Cria o motor: uma fila LIFO (o pedido mais recente vai primeiro, o item na tela), um arquivo por vez, tempo-limite
 * por arquivo e disjuntor (breaker) que pausa tudo depois de quedas seguidas. Quem chama: thumbAuto.ts (no app) e os testes.
 */
export function createThumbEngine(deps: ThumbDeps) {
  const maxBytes = deps.maxBytes ?? THUMB_MAX_BYTES;
  const timeoutMs = deps.timeoutMs ?? THUMB_TIMEOUT_MS;
  const queue: Job[] = [];
  /** pedidos de miniatura em andamento por documento (dois itens na tela pedindo o mesmo doc = uma tentativa) */
  const inflight = new Map<string, { p: Promise<ThumbResult>; ctrl: AbortController; waiters: number }>();
  let running = false;
  let recovered: Promise<void> | null = null;
  let current: { job: Job; ctrl: AbortController } | null = null;

  const now = deps.now ?? Date.now;
  /** S-B3b (disjuntor): miniaturas automáticas paradas nesta sessão */
  let paused = false;
  const readBreaker = (): BreakerRecord | null => { try { return deps.breaker?.read() ?? null; } catch { return null; } };
  const writeBreaker = (r: BreakerRecord) => { try { deps.breaker?.write(r); } catch { /* sem registro: pausa só na sessão */ } };

  /**
   * Uma vez por sessão: 'tentando' que sobrou = o app caiu desenhando aquele arquivo → 'falhou' para sempre.
   * S-B3b: depois de uma queda, as automáticas param nesta sessão (a pasta pode ter outros PDFs que derrubam o
   * renderizador; sem isso cada abertura derrubaria de novo). Segunda queda em 7 dias = paradas até retomarMiniaturas().
   * Se não der para resolver as marcas (banco falhou), também para: só retoma com o 'tentando' resolvido.
   */
  const recover = () => (recovered ??= (async () => {
    const rec = readBreaker();
    if (rec && rec.n >= 2 && now() - rec.at < BREAKER_WINDOW_MS) paused = true;
    let left: string[] = [];
    try { left = await deps.interrupted(); } catch { paused = true; return; }
    if (!left.length) return;
    paused = true;
    try { for (const id of left) await deps.update(id, { thumbState: 'falhou' }); } catch { /* fica 'tentando' = continua parado */ }
    const n = (rec && now() - rec.at < BREAKER_WINDOW_MS ? rec.n : 0) + 1;
    writeBreaker({ n, at: now() });
  })());

  /** Estado já decidido sem ler o arquivo (ou null = precisa tentar). */
  function decided(d: ThumbDoc | undefined): ThumbResult | null {
    if (!d) return { tipo: 'falhou' };
    if (d.missing) return { tipo: 'indisponivel' };
    if (d.thumbState === 'senha') return { tipo: 'senha' };
    if (d.thumbState === 'falhou' || d.thumbState === 'tentando') return { tipo: 'falhou' };
    if (d.thumbState === 'grande') return { tipo: 'grande' };
    if (typeof d.sizeBytes === 'number' && d.sizeBytes > maxBytes) return { tipo: 'grande' };
    return null;
  }

  function enqueue<T extends ThumbResult | PreviewResult>(j: Omit<Job, 'resolve' | 'reject'>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job: Job = { ...j, resolve: resolve as Job['resolve'], reject };
      if (j.signal?.aborted) { reject(abortError()); return; }
      queue.push(job);
      j.signal?.addEventListener('abort', () => {
        const k = queue.indexOf(job);
        if (k >= 0) { queue.splice(k, 1); reject(abortError()); }
        else if (current?.job === job) current.ctrl.abort();   // em andamento: destrói o pdf.js daquele arquivo
      }, { once: true });
      void pump();
    });
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const job = queue.pop()!;                       // o mais recente primeiro (o que está na tela agora)
        if (job.signal?.aborted) { job.reject(abortError()); continue; }
        try { job.resolve(await run(job)); }
        catch (e) { job.reject(e); }
        await new Promise(r => setTimeout(r, 0));       // cede a vez para a interface
      }
    } finally { running = false; }
  }

  async function run(job: Job): Promise<ThumbResult | PreviewResult> {
    const d = await deps.getDoc(job.docId);
    const pre = decided(d);
    if (pre) return job.kind === 'preview' && pre.tipo === 'indisponivel' ? { tipo: 'falhou' } : pre;   // a prévia não tem 'indisponivel'
    if (job.kind === 'thumb' && d!.thumbDataUrl) return { tipo: 'ok', url: d!.thumbDataUrl };
    if (job.kind === 'thumb' && paused) return { tipo: 'desligado' };
    if (job.kind === 'thumb' && !(await deps.enabled())) return { tipo: 'desligado' };
    const doc = d!;
    const ctrl = new AbortController();
    current = { job, ctrl };
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
    /** leitura e desenho em andamento: a fila só segue quando pararem (nunca duas leituras grandes juntas, S-B10) */
    const work: Promise<unknown>[] = [];
    const track = <T,>(p: Promise<T>) => { work.push(p.catch(() => undefined)); return p; };
    try {
      // marca ANTES de abrir: se o WebView cair daqui até o fim, o arquivo não é tentado de novo. Dentro do try (M-5):
      // se o banco falhar aqui, o arquivo nem é aberto, e o temporizador e o `current` são limpos no finally.
      await deps.update(doc.id, { thumbState: 'tentando' });
      const bytes = await race(track(deps.readBytes(doc.uri, { maxBytes, signal: ctrl.signal })), ctrl.signal);
      if (bytes.length > maxBytes) { await deps.update(doc.id, { thumbState: 'grande' }); return { tipo: 'grande' }; }
      const out = await race(track(deps.render(bytes, job.width, job.pages, ctrl.signal)), ctrl.signal);
      if (out === 'senha') { await deps.update(doc.id, { thumbState: 'senha', thumbDataUrl: undefined }); return { tipo: 'senha' }; }
      if (!out.length || !out.every(u => typeof u === 'string' && u.startsWith('data:image/'))) throw new Error('miniatura vazia');
      if (job.kind === 'thumb') {
        await deps.update(doc.id, { thumbDataUrl: out[0], thumbState: undefined });
        return { tipo: 'ok', url: out[0] };
      }
      // prévia: tira a marca; aproveita a 1ª página para a miniatura da lista se ainda não havia
      await deps.update(doc.id, doc.thumbDataUrl ? { thumbState: undefined } : { thumbState: undefined, thumbDataUrl: out[0] });
      return { tipo: 'ok', urls: out };
    } catch (e) {
      if (isUnavailable(e)) {                            // o arquivo sumiu (não é falha): nada fica marcado, a tela diz "não encontrado"
        await deps.update(doc.id, { thumbState: undefined }).catch(() => undefined);
        return job.kind === 'thumb' ? { tipo: 'indisponivel' } : { tipo: 'falhou' };
      }
      if (isAbort(e) && !timedOut) {                    // cancelado pela tela (saiu da vista): não é falha
        await deps.update(doc.id, { thumbState: undefined }).catch(() => undefined);
        throw abortError();
      }
      if (isTooBig(e)) {                                 // tamanho real acima do teto (o da varredura estava velho)
        await deps.update(doc.id, { thumbState: 'grande' }).catch(() => undefined);
        return { tipo: 'grande' };
      }
      await deps.update(doc.id, { thumbState: 'falhou' }).catch(() => undefined);   // tempo-limite ou erro: nunca mais
      return { tipo: 'falhou' };
    } finally {
      clearTimeout(timer);
      if (work.length) {                                 // espera a leitura/desenho pararem de verdade (com teto)
        let t: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.all(work), new Promise(r => { t = setTimeout(r, STOP_WAIT_MS); })]);
        clearTimeout(t);
      }
      if (current?.ctrl === ctrl) current = null;
    }
  }

  return {
    /** Miniatura da 1ª página para a lista/grade. Rejeita com AbortError se o `signal` cancelar. */
    async pedirMiniatura(docId: string, o: { signal?: AbortSignal } = {}): Promise<ThumbResult> {
      await recover();
      if (paused) {
        const d = await deps.getDoc(docId);
        if (d?.thumbDataUrl) return { tipo: 'ok', url: d.thumbDataUrl };   // a que já existe continua
        return decided(d) ?? { tipo: 'desligado' };                         // falhou/senha/grande continuam visíveis
      }
      if (!(await deps.enabled())) {
        const d = await deps.getDoc(docId);
        return d?.thumbDataUrl ? { tipo: 'ok', url: d.thumbDataUrl } : { tipo: 'desligado' };   // a que já existe continua
      }
      const d = await deps.getDoc(docId);
      if (d?.thumbDataUrl) return { tipo: 'ok', url: d.thumbDataUrl };
      const pre = decided(d);
      if (pre) return pre;
      // mesmo documento já na fila/desenhando: junta. A tentativa só é cancelada quando TODOS os que esperam cancelarem.
      let f = inflight.get(docId);
      // I-1 (Otto): uma entrada já cancelada (todos saíram da tela) só sai do mapa depois; pedido novo cria outra
      if (!f || f.ctrl.signal.aborted) {
        const ctrl = new AbortController();
        const p = enqueue<ThumbResult>({ docId, kind: 'thumb', pages: 1, width: THUMB_WIDTH, signal: ctrl.signal });
        const entry = { p, ctrl, waiters: 0 };
        f = entry;
        inflight.set(docId, entry);
        const clear = () => { if (inflight.get(docId) === entry) inflight.delete(docId); };
        p.then(clear, clear);
      }
      const entry = f;
      entry.waiters++;
      if (!o.signal) return entry.p;
      const sig = o.signal;
      const leave = () => { if (--entry.waiters <= 0) entry.ctrl.abort(); };
      if (sig.aborted) { leave(); throw abortError(); }
      sig.addEventListener('abort', leave, { once: true });
      return race(entry.p, sig).finally(() => sig.removeEventListener('abort', leave));
    },
    /** Primeiras páginas (padrão 3) para a folha de pré-visualização, sem abrir o visualizador. */
    async previaPaginas(docId: string, o: { pages?: number; width?: number; signal?: AbortSignal } = {}): Promise<PreviewResult> {
      await recover();
      const pages = Math.max(1, Math.min(PREVIEW_PAGES, Math.floor(o.pages ?? PREVIEW_PAGES)));
      const width = Math.max(40, Math.min(512, Math.round(o.width ?? PREVIEW_WIDTH)));
      return enqueue<PreviewResult>({ docId, kind: 'preview', pages, width, signal: o.signal });
    },
    /** S-B3b: as automáticas estão paradas por causa de uma queda? (a tela mostra "Mostrar miniaturas") */
    async miniaturasPausadas(): Promise<boolean> { await recover(); return paused; },
    /** S-B3b: o usuário pediu para voltar a gerar as miniaturas automáticas (zera o registro de quedas). */
    async retomarMiniaturas(): Promise<RetomarResult> {
      await recover();
      // 'tentando' que sobrou (de outra aba ou de uma falha do banco na abertura): tenta resolver agora
      let left: string[];
      try {
        left = await deps.interrupted();
        if (!current) for (const id of left) await deps.update(id, { thumbState: 'falhou' });
        left = current ? left.filter(id => id !== current!.job.docId) : await deps.interrupted();
      } catch { return { ok: false, motivo: RETOMAR_MOTIVO.banco }; }
      if (left.length) return { ok: false, motivo: RETOMAR_MOTIVO.pendente };
      writeBreaker({ n: 0, at: 0 });
      paused = false;
      return { ok: true };
    },
    /** Cancela tudo o que está na fila e o que está desenhando (ex.: saiu da tela de arquivos). */
    cancelarMiniaturas() {
      for (const j of queue.splice(0)) j.reject(abortError());
      current?.ctrl.abort();
    },
    /** só para testes */
    get _estado() { return { fila: queue.length, rodando: running }; },
  };
}

/** Espera `p`, mas rejeita com AbortError assim que o signal abortar. */
/** Corrida entre `p` e o signal: rejeita com AbortError assim que o signal abortar, sem esperar `p`. */
function race<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const on = () => reject(abortError());
    signal.addEventListener('abort', on, { once: true });
    p.then(v => { signal.removeEventListener('abort', on); resolve(v); }, e => { signal.removeEventListener('abort', on); reject(e); });
  });
}
