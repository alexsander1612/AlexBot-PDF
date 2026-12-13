// tests/convert-ajuda.ts : ajuda COMPARTILHADA dos testes de ponta a ponta do conversor (C15, Teo). Não é suíte
// (o run-tests.mjs só roda *.test.ts). Liga a API PÚBLICA `converter` (src/core/convert/index.ts) ao núcleo de verdade
// (criarNucleo + depsDoWorker) por um Worker falso em memória, e um gravador que guarda os arquivos em RAM.
import { readFileSync } from 'node:fs';
import './convert-node.ts';   // ganchos do node (pdf.js legacy, UPNG, engine): antes de qualquer pdf-lib
import { ClienteConversao } from '../src/core/convert/cliente.ts';
import type { WorkerLike } from '../src/core/convert/cliente.ts';
import { criarNucleo } from '../src/core/convert/nucleo.ts';
import type { DepsWorker } from '../src/core/convert/nucleo.ts';
import { depsDoWorker } from '../src/core/convert/registro.ts';
import { converter, configurarGravador } from '../src/core/convert/index.ts';
import type { ArquivoGerado, Gravador, Pedido, Resultado } from '../src/core/convert/contrato.ts';

/** Lê fontes do próprio app (public/fonts), como o lerFonteDoApp faria no aparelho. Só nomes simples. */
export async function lerFonteDisco(nome: string): Promise<Uint8Array> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(nome) || nome.includes('..')) throw new Error('nome de fonte inválido');
  return new Uint8Array(readFileSync(new URL(`../public/fonts/${nome}`, import.meta.url)));
}

/** Worker falso: o núcleo de verdade do outro lado de um MessageChannel (as transferências são reais). */
function workerEmMemoria(): WorkerLike {
  const canal = new MessageChannel();
  const deps: DepsWorker = { ...depsDoWorker(), lerFonte: lerFonteDisco };
  const nucleo = criarNucleo({ enviar: (m, t) => canal.port2.postMessage(m, t ?? []) }, deps);
  canal.port2.onmessage = (e: MessageEvent) => nucleo.receber(e.data);
  const w: WorkerLike = {
    onmessage: null, onerror: null,
    postMessage(m: unknown, t?: Transferable[]) { canal.port1.postMessage(m, t ?? []); },
    terminate() { canal.port1.close(); canal.port2.close(); },
  };
  canal.port1.onmessage = (e: MessageEvent) => w.onmessage?.({ data: e.data });
  (canal.port1 as unknown as { unref(): void }).unref(); (canal.port2 as unknown as { unref(): void }).unref();
  return w;
}

/** Instala o Worker falso no globalThis (o index.ts chama `new Worker(...)`). Uma vez por processo. */
let instalado = false;
function instalarWorkerFalso(): void {
  if (instalado) return;
  instalado = true;
  (globalThis as unknown as { Worker: unknown }).Worker = class { constructor() { return workerEmMemoria() as unknown as object; } };
}

export interface SaidaMemoria { nome: string; mime: string; bytes: Uint8Array }
export interface Executado { resultado: Resultado; arquivos: SaidaMemoria[]; ms: number; pico: number }

/** Gravador em memória: guarda cada arquivo concluído (com o grupo, se houver). */
function gravadorMemoria(guarda: SaidaMemoria[]): Gravador {
  return {
    async abrir(o) {
      const partes: Uint8Array[] = [];
      return {
        async escrever(p) { partes.push(p.slice()); },
        async concluir(): Promise<ArquivoGerado> {
          const total = partes.reduce((s, p) => s + p.length, 0);
          const bytes = new Uint8Array(total);
          let off = 0;
          for (const p of partes) { bytes.set(p, off); off += p.length; }
          guarda.push({ nome: o.grupo ? `${o.grupo}/${o.nome}` : o.nome, mime: o.mime, bytes });
          return { caminho: o.nome, nome: o.nome, tamanho: total, mime: o.mime };
        },
        async abortar() { partes.length = 0; },
      };
    },
  };
}

/**
 * Converte pela API pública (`converter`) e devolve os arquivos em memória. Nunca lança por erro do conversor:
 * quem chama vê `erro` (o código ConvertError) para classificar a célula da matriz.
 */
export async function converterNoNode(pedidoOriginal: Pedido): Promise<Executado & { erro?: { codigo: string; mensagem: string } }> {
  // Cópia: o núcleo recebe os bytes por transferência (postMessage), que DESTACA o buffer de quem chamou.
  // Sem a cópia, a amostra reusada numa segunda conversão chega vazia e falha por INTERNO (achado do teste).
  const pedido: Pedido = { ...pedidoOriginal, entradas: pedidoOriginal.entradas.map(e => ({ ...e, bytes: e.bytes?.slice() })) };
  instalarWorkerFalso();
  const arquivos: SaidaMemoria[] = [];
  configurarGravador(gravadorMemoria(arquivos));
  const t0 = performance.now();
  const memIni = process.memoryUsage().arrayBuffers + process.memoryUsage().heapUsed;
  let pico = memIni;
  const olho = setInterval(() => { const m = process.memoryUsage(); pico = Math.max(pico, m.arrayBuffers + m.heapUsed); }, 5);
  try {
    const resultado = await converter(pedido, { progresso() {}, sinal: new AbortController().signal, confirmarOcr: async () => true });
    return { resultado, arquivos, ms: performance.now() - t0, pico: pico - memIni };
  } catch (e) {
    const err = e as { codigo?: string; message?: string };
    const resultado: Resultado = { arquivos: [], avisos: [], paginas: 0, duracaoMs: performance.now() - t0 };
    return { resultado, arquivos, ms: performance.now() - t0, pico: pico - memIni, erro: { codigo: err.codigo ?? 'INTERNO', mensagem: err.message ?? String(e) } };
  } finally { clearInterval(olho); }
}

