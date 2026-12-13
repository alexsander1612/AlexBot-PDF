/**
 * Fase C (C01, Bento): cliente do worker do conversor, na JANELA. Não é o cliente do worker de edição (esse mata
 * em 120 s e não serve para conversão). Um trabalho por vez; a fila de arquivos mora no job.ts.
 *
 *  - Progresso repassado como chega (o Medidor de progresso.ts limita a 10 mensagens por segundo).
 *  - 'abrir' / 'pedaco' / 'fechar' são tratados em ordem por `ev`; cada um recebe um 'ok' com o mesmo `seq`
 *    (contrapressão). Se `ev` falhar, o 'ok' leva o erro e o worker para.
 *  - Cancelar: manda 'cancelar'; se o worker não terminar em `cancelarMs` (2 s), mata o worker (terminate).
 *    Com o worker morto, o trabalho só termina (rejeita CANCELADO) DEPOIS da fila da janela: uma gravação em curso
 *    (commit) acaba antes, para o job poder descartar o que ficou concluído. Depois do cancelamento, a janela não
 *    abre nem grava nada novo ('abrir'/'pedaco'/'fechar' respondem CANCELADO).
 *  - Vigia: `semSinalMs` (120 s) sem nenhuma mensagem do worker encerra o trabalho com SEM_RESPOSTA. Enquanto `ev`
 *    está rodando (gravação na janela), o vigia fica pausado: a demora é nossa, não do worker.
 *  - Bytes de entrada e de página são TRANSFERIDOS quando a visão cobre o buffer inteiro; senão são copiados.
 */
import type { DoWorker, ErroNoFio, ImagemDoc, PaginaCrua, ParaWorker } from './contrato.ts';
import { ConvertError, paraConvertError, reviverErro, serializarErro } from './erros.ts';
import { LIMITES } from './limites.ts';

/** O mínimo que o cliente usa de um Worker (ou de uma porta de teste). */
export interface WorkerLike {
  postMessage(msg: unknown, transferir?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

type Iniciar = Extract<ParaWorker, { t: 'iniciar' }>;
type Fim = Extract<DoWorker, { t: 'fim' }>;
export interface EventosTrabalho {
  progresso(p: Extract<DoWorker, { t: 'progresso' }>): void;
  abrir(m: Extract<DoWorker, { t: 'abrir' }>): Promise<void>;
  pedaco(m: Extract<DoWorker, { t: 'pedaco' }>): Promise<void>;
  fechar(m: Extract<DoWorker, { t: 'fechar' }>): Promise<void>;
}
export interface OpcoesCliente {
  criarWorker(): WorkerLike;
  semSinalMs?: number;
  cancelarMs?: number;
}

interface Ativo {
  id: number;
  ev: EventosTrabalho;
  resolver: (f: Fim) => void;
  rejeitar: (e: unknown) => void;
  vigia: ReturnType<typeof setTimeout> | null;
  matar: ReturnType<typeof setTimeout> | null;
  janelaOcupada: number;
  fila: Promise<void>;
  falhaJanela: unknown;
  cancelado: boolean;
  espera: { indice: number; resolver: () => void; rejeitar: (e: unknown) => void } | null;
  sinal: AbortSignal | null;
  aoAbortar: (() => void) | null;
  fechado: boolean;
}

/** O cliente TRANSFERE os bytes ao worker (sem cópia, para não dobrar a memória); quem chama já entrega uma cópia (job.ts:179-182 e as telas). */
const copiaSeInteira = (b: Uint8Array): Uint8Array => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : b.slice(0));

export class ClienteConversao {
  private criar: () => WorkerLike;
  private semSinalMs: number;
  private cancelarMs: number;
  private worker: WorkerLike | null = null;
  private atual: Ativo | null = null;

  constructor(o: OpcoesCliente) {
    this.criar = o.criarWorker;
    this.semSinalMs = o.semSinalMs ?? LIMITES.tempo.semSinalMs;
    this.cancelarMs = o.cancelarMs ?? LIMITES.tempo.cancelarMs;
  }

  /** Há um trabalho em curso? */
  get ocupado(): boolean { return this.atual !== null; }

  /** Inicia um trabalho e espera o 'fim' (ou o erro). Um por vez: com outro em curso rejeita com OCUPADO. */
  executar(inicio: Iniciar, ev: EventosTrabalho, sinal?: AbortSignal): Promise<Fim> {
    if (this.atual) return Promise.reject(new ConvertError('OCUPADO'));
    if (sinal?.aborted) return Promise.reject(new ConvertError('CANCELADO'));
    const w = this.worker ?? this.abrirWorker();
    return new Promise<Fim>((resolver, rejeitar) => {
      const a: Ativo = {
        id: inicio.id, ev, resolver, rejeitar, vigia: null, matar: null, janelaOcupada: 0, fila: Promise.resolve(),
        falhaJanela: null, cancelado: false, espera: null, sinal: sinal ?? null, aoAbortar: null, fechado: false,
      };
      this.atual = a;
      if (sinal) {
        a.aoAbortar = () => this.cancelar();
        sinal.addEventListener('abort', a.aoAbortar, { once: true });
      }
      this.armarVigia(a);
      let msg: Iniciar = inicio;
      const transferir: Transferable[] = [];
      if (inicio.bytes) {
        const bytes = copiaSeInteira(inicio.bytes);
        transferir.push(bytes.buffer as ArrayBuffer);
        msg = { ...inicio, bytes };
      }
      if (inicio.partes) {
        // PDFs já convertidos, feitos pela própria janela: podem ser transferidos sem cópia
        const partes = inicio.partes.map(copiaSeInteira);
        for (const p of partes) transferir.push(p.buffer as ArrayBuffer);
        msg = { ...msg, partes } as Iniciar;
      }
      try { w.postMessage(msg, transferir); }
      catch (e) { this.encerrar(a, paraConvertError(e), true); }
    });
  }

  /** Manda uma página crua (PDF pela janela). Resolve quando o worker confirma com 'recebida'. */
  enviarPagina(pagina: PaginaCrua, imagens: ImagemDoc[]): Promise<void> {
    const a = this.atual;
    if (!a || a.fechado || !this.worker) return Promise.reject(new ConvertError('INTERNO'));
    if (a.cancelado) return Promise.reject(new ConvertError('CANCELADO'));
    const transferir: Transferable[] = [];
    const imgs = imagens.map(im => {
      const bytes = copiaSeInteira(im.bytes);
      transferir.push(bytes.buffer as ArrayBuffer);
      return { ...im, bytes };
    });
    return new Promise<void>((resolver, rejeitar) => {
      a.espera = { indice: pagina.indice, resolver, rejeitar };
      this.worker!.postMessage({ t: 'pagina', id: a.id, pagina, imagens: imgs } satisfies ParaWorker, transferir);
    });
  }

  /** Não há mais páginas: o worker fecha a análise e segue para a escrita. */
  fecharPaginas(): void {
    const a = this.atual;
    if (!a || a.fechado || !this.worker) return;
    this.worker.postMessage({ t: 'paginas-fim', id: a.id } satisfies ParaWorker);
  }

  /** Sinal de vida da janela durante trabalho longo que não manda mensagem (ex.: página sendo extraída). */
  marcarVivo(): void { if (this.atual) this.armarVigia(this.atual); }

  /** Pede o cancelamento. Se o worker não parar em `cancelarMs`, ele é morto. */
  cancelar(): void {
    const a = this.atual;
    if (!a || a.cancelado || a.fechado) return;
    a.cancelado = true;
    if (a.espera) { a.espera.rejeitar(new ConvertError('CANCELADO')); a.espera = null; }
    try { this.worker?.postMessage({ t: 'cancelar', id: a.id } satisfies ParaWorker); } catch { /* o worker já pode ter caído */ }
    a.matar = setTimeout(() => this.encerrar(a, new ConvertError('CANCELADO'), true), this.cancelarMs);
  }

  /** Mata o worker (ex.: ao sair do app). Um trabalho em curso é rejeitado. */
  encerrar(a: Ativo | null = this.atual, erro: unknown = new ConvertError('CANCELADO'), matarWorker = false): void {
    if (matarWorker && this.worker) { try { this.worker.terminate(); } catch { /* já morto */ } this.worker = null; }
    if (!a) return;
    // Com o worker morto, o fim só sai depois da fila da janela: uma gravação em curso (commit) termina antes,
    // e o job vê o arquivo concluído para descartá-lo. Sem worker a fila não é esperada (nada mais chega dele).
    if (matarWorker) a.fila.then(() => this.concluir(a, erro, null));
    else this.concluir(a, erro, null);
  }

  // ───────── internos ─────────

  private abrirWorker(): WorkerLike {
    const w = this.criar();
    w.onmessage = e => this.receber(e.data as DoWorker);
    w.onerror = () => {
      const a = this.atual;
      if (this.worker) { try { this.worker.terminate(); } catch { /* */ } this.worker = null; }
      if (a) a.fila.then(() => this.concluir(a, new ConvertError('INTERNO'), null));
    };
    this.worker = w;
    return w;
  }

  private armarVigia(a: Ativo): void {
    if (a.vigia) clearTimeout(a.vigia);
    a.vigia = null;
    if (a.fechado || a.janelaOcupada > 0) return;
    a.vigia = setTimeout(() => {
      a.vigia = null;
      if (this.atual === a) this.encerrar(a, new ConvertError('SEM_RESPOSTA'), true);
    }, this.semSinalMs);
  }

  private receber(m: DoWorker): void {
    const a = this.atual;
    if (!a || a.fechado || !m || typeof m !== 'object') return;
    if (m.t === 'pronto') return;
    if (m.id !== a.id) return;
    this.armarVigia(a);
    switch (m.t) {
      case 'vivo':
        return;
      case 'progresso':
        try { a.ev.progresso(m); } catch { /* a interface não derruba o trabalho */ }
        return;
      case 'recebida':
        if (a.espera && a.espera.indice === m.indice) { const e = a.espera; a.espera = null; e.resolver(); }
        return;
      case 'abrir':
      case 'pedaco':
      case 'fechar':
        a.fila = a.fila.then(() => this.tratarJanela(a, m));
        return;
      case 'fim':
        a.fila = a.fila.then(() => {
          if (a.falhaJanela) this.concluir(a, a.falhaJanela, null);
          else if (a.cancelado) this.concluir(a, new ConvertError('CANCELADO'), null);
          else this.concluir(a, null, m);
        });
        return;
      case 'erro':
        a.fila = a.fila.then(() => this.concluir(a, reviverErro(m.erro), null));
        return;
      default:
        return;
    }
  }

  private async tratarJanela(a: Ativo, m: Extract<DoWorker, { t: 'abrir' | 'pedaco' | 'fechar' }>): Promise<void> {
    if (a.fechado) return;
    if (a.falhaJanela) { this.postarOk(a, m.seq, serializarErro(a.falhaJanela)); return; }
    // Cancelado: não abre nem grava nada novo (o que já está aberto é abortado pelo job)
    if (a.cancelado) { this.postarOk(a, m.seq, serializarErro(new ConvertError('CANCELADO'))); return; }
    a.janelaOcupada++;
    if (a.vigia) { clearTimeout(a.vigia); a.vigia = null; }
    try {
      if (m.t === 'abrir') await a.ev.abrir(m);
      else if (m.t === 'pedaco') await a.ev.pedaco(m);
      else await a.ev.fechar(m);
      this.postarOk(a, m.seq);
    } catch (e) {
      a.falhaJanela = e;
      this.postarOk(a, m.seq, serializarErro(e));
    } finally {
      a.janelaOcupada--;
      this.armarVigia(a);
    }
  }

  private postarOk(a: Ativo, seq: number, erro?: ErroNoFio): void {
    try { this.worker?.postMessage({ t: 'ok', id: a.id, seq, erro } satisfies ParaWorker); } catch { /* o worker caiu */ }
  }

  /** Fim do trabalho: sucesso (fim) ou erro. Limpa tudo e libera o cliente. */
  private concluir(a: Ativo, erro: unknown, fim: Fim | null): void {
    if (a.fechado) return;
    a.fechado = true;
    if (a.vigia) clearTimeout(a.vigia);
    if (a.matar) clearTimeout(a.matar);
    if (a.sinal && a.aoAbortar) a.sinal.removeEventListener('abort', a.aoAbortar);
    if (a.espera) { a.espera.rejeitar(erro ?? new ConvertError('INTERNO')); a.espera = null; }
    if (this.atual === a) this.atual = null;
    if (erro || !fim) a.rejeitar(erro ?? new ConvertError('INTERNO'));
    else a.resolver(fim);
  }
}

