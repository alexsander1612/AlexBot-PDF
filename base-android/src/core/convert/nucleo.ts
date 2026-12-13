/**
 * Fase C (C01, Bento): núcleo do worker do conversor. PURO (sem `self`): o `convert.worker.ts` só liga o `self` a
 * ele, e os testes no node ligam uma porta falsa ou um MessageChannel.
 *
 * Um trabalho por vez. Dois caminhos:
 *  - bytes (`iniciar` com `bytes`): Leitor (worker) → DocModel → adaptar → Escritor → pedaços para a janela;
 *  - páginas (`iniciar` sem bytes): a janela manda as PaginaCrua ('pagina', com contrapressão 'recebida'), depois
 *    'paginas-fim'; Analisador (C04) → Conteudo → adaptar → Escritor → pedaços.
 * Gravação: cada arquivo é 'abrir' + 'pedaco'* + 'fechar', e a janela responde 'ok' com o mesmo `seq`.
 * Cada `escrever` espera o 'ok' (contrapressão). Termina com 'fim' (avisos, páginas) ou 'erro'.
 * Cancelar: 'cancelar' liga a bandeira; o laço confere em `ctx.conferir()`; esperas por 'ok' são desfeitas.
 * Avisos (C07, decisão do canal): só o `ctx.aviso` conta. `doc.avisos` que um leitor ou o analisador devolver é
 * IGNORADO, para não contar em dobro. Etapa 3 'Gravando': o escritor chama `ctx.gravando()` antes de gravar.
 */
import type {
  Analisador, Aviso, DocModel, Escritor, Etapa, Leitor, ArquivoSaida, DoWorker, FormatoEntrada, FormatoSaida,
  ImagemDoc, IdImagem, PaginaCrua, ParaWorker, Saida, Unidade,
} from './contrato.ts';
import { ConvertError, reviverErro, serializarErro } from './erros.ts';
import { LIMITES } from './limites.ts';
import type { Limites } from './limites.ts';
import { criarCtx } from './ctx.ts';
import type { CtxDoWorker, Decodificar } from './ctx.ts';
import { adaptar } from './adaptar.ts';
import { nomeBaseDe } from './formatos.ts';
/** Pedaço de saída do Juntar (o mesmo tamanho que o escritor de PDF usa). */
const TAM_BLOCO_JUNTAR = 256 * 1024;

export interface PortaWorker { enviar(msg: DoWorker, transferir?: Transferable[]): void }

export interface DepsWorker {
  limites?: Limites;
  leitorDe(f: FormatoEntrada): Promise<Leitor>;
  escritorDe(f: FormatoSaida): Promise<Escritor>;
  analisadorDe?(): Promise<Analisador>;
  lerFonte(nome: string): Promise<Uint8Array>;
  decodificar?: Decodificar;
  /** Relógio injetável (testes). */
  agora?: () => number;
}
export interface NucleoWorker { receber(msg: ParaWorker): void; readonly ocupado: boolean }

type Iniciar = Extract<ParaWorker, { t: 'iniciar' }>;
type Pendente = { resolve(): void; reject(e: unknown): void };
interface Trabalho {
  id: number;
  cancelado: boolean;
  etapa: Etapa;
  unidade: Unidade;
  ctx: CtxDoWorker;
  imagens: Map<IdImagem, ImagemDoc>;
  oks: Map<number, Pendente>;
  seq: number;
  arquivos: number;
  ultimoProg: number;
  ultimoEnvio: number;
  ultimoCeder: number;
  coleta?: { paginas: PaginaCrua[]; ok(): void; falhou(e: unknown): void; promessa: Promise<void> };
}

const SEM_RESPOSTA_MS = 1000;   // "estou vivo" pelo menos a cada 1 s quando não há outra mensagem

export function criarNucleo(porta: PortaWorker, deps: DepsWorker): NucleoWorker {
  const agora = deps.agora ?? (() => Date.now());
  const limites = deps.limites ?? LIMITES;
  let t: Trabalho | null = null;

  const enviar = (msg: DoWorker, transferir?: Transferable[]) => {
    if (t) t.ultimoEnvio = agora();
    porta.enviar(msg, transferir);
  };
  const conferir = () => { if (t && t.cancelado) throw new ConvertError('CANCELADO'); };
  const marcarVivo = (id: number) => { if (t && agora() - t.ultimoEnvio >= SEM_RESPOSTA_MS) enviar({ t: 'vivo', id }); };

  function criarSaida(tr: Trabalho): Saida {
    const op = (monta: (seq: number) => { msg: DoWorker; transferir?: Transferable[] }): Promise<void> => {
      conferir();
      const seq = ++tr.seq;
      const { msg, transferir } = monta(seq);
      const p = new Promise<void>((resolve, reject) => { tr.oks.set(seq, { resolve, reject }); });
      p.catch(() => undefined);                       // a falha é tratada por quem espera; sem aviso solto
      enviar(msg, transferir);
      return p;
    };
    return {
      arquivo(nome: string, mime: string): ArquivoSaida {
        const arquivo = ++tr.arquivos;
        let fila: Promise<void> = op(seq => ({ msg: { t: 'abrir', id: tr.id, seq, arquivo, nome, mime } }));
        return {
          escrever(pedaco: Uint8Array): Promise<void> {
            fila = fila.then(() => op(seq => {
              // transferir só o buffer inteiro; visão parcial é copiada (o chamador pode reusar o seu)
              const inteiro = pedaco.byteOffset === 0 && pedaco.byteLength === pedaco.buffer.byteLength;
              const bytes = inteiro ? pedaco : pedaco.slice(0);
              return { msg: { t: 'pedaco', id: tr.id, seq, arquivo, bytes }, transferir: [bytes.buffer as ArrayBuffer] };
            }));
            return fila;
          },
          fechar(): Promise<void> {
            fila = fila.then(() => op(seq => ({ msg: { t: 'fechar', id: tr.id, seq, arquivo } })));
            return fila;
          },
        };
      },
    };
  }

  async function coletarPaginas(tr: Trabalho): Promise<PaginaCrua[]> {
    await tr.coleta!.promessa;
    return tr.coleta!.paginas;
  }

  async function rodar(msg: Iniciar, tr: Trabalho): Promise<void> {
    try {
      if (msg.partes) {
        // (correção 3) Juntar: os PDFs de entrada já vêm prontos; junta e grava direto, sem escritor
        tr.etapa = 2;
        // import sob demanda: o pdf-lib só carrega quando há o que juntar (não muda a ordem de carga dos outros caminhos)
        const { juntarPdfs } = await import('./compor/juntar.ts');
        const juntado = await juntarPdfs(msg.partes, tr.ctx);
        tr.ctx.paginas(juntado.paginas);
        tr.ctx.gravando?.();
        const arq = criarSaida(tr).arquivo(msg.nome, 'application/pdf');
        for (let i = 0; i < juntado.bytes.length; i += TAM_BLOCO_JUNTAR) {
          conferir();
          await arq.escrever(juntado.bytes.subarray(i, Math.min(juntado.bytes.length, i + TAM_BLOCO_JUNTAR)));
        }
        await arq.fechar();
        enviar({ t: 'fim', id: tr.id, avisos: tr.ctx.avisosDoTrabalho(), paginas: tr.ctx.paginasDoTrabalho() });
        return;
      }
      let doc: DocModel;
      if (msg.bytes) {
        tr.etapa = 0;
        const leitor = await deps.leitorDe(msg.de);
        conferir();
        doc = await leitor.ler(msg.bytes, msg.entrada, tr.ctx);
        for (const [k, v] of doc.imagens) tr.imagens.set(k, v);
        doc.imagens = tr.imagens;
      } else {
        if (!tr.coleta) throw new ConvertError('INTERNO');
        const paginas = await coletarPaginas(tr);
        conferir();
        if (!deps.analisadorDe) throw new ConvertError('NAO_SUPORTADO');
        const analisador = await deps.analisadorDe();
        tr.etapa = 1;
        const conteudo = await analisador.analisar(paginas, msg.forma ?? 'fixo', msg.saida, tr.ctx, tr.imagens);
        doc = { meta: {}, conteudo, imagens: tr.imagens, avisos: [] };
      }
      tr.etapa = 2;
      const escritor = await deps.escritorDe(msg.para);
      conferir();
      const pronto = adaptar(doc, escritor.aceita);
      await escritor.escrever(pronto, msg.saida, tr.ctx, criarSaida(tr));
      const avisos: Aviso[] = tr.ctx.avisosDoTrabalho();
      enviar({ t: 'fim', id: tr.id, avisos, paginas: tr.ctx.paginasDoTrabalho() });
    } catch (e) {
      const erro = serializarErro(tr.cancelado ? new ConvertError('CANCELADO') : e);
      enviar({ t: 'erro', id: tr.id, erro });
    } finally {
      if (t === tr) t = null;
    }
  }

  function iniciar(msg: Iniciar): void {
    if (t) { enviar({ t: 'erro', id: msg.id, erro: serializarErro(new ConvertError('OCUPADO')) }); return; }
    const tr: Trabalho = {
      id: msg.id, cancelado: false, etapa: 0, unidade: 'pagina', imagens: new Map(), oks: new Map(), seq: 0, arquivos: 0,
      ultimoProg: -Infinity, ultimoEnvio: agora(), ultimoCeder: -Infinity,
      ctx: null as unknown as CtxDoWorker,   // placeholder: o tipo exige um ctx, e o real é criado logo abaixo (tr.ctx = criarCtx)
    };
    tr.ctx = criarCtx({
      nomeBase: nomeBaseDe(msg.nome),
      limites,
      imagens: tr.imagens,
      conferir,
      decodificar: deps.decodificar,
      lerFonte: deps.lerFonte,
      gravando() {
        if (tr.etapa >= 3) return;
        tr.etapa = 3;
        enviar({ t: 'progresso', id: tr.id, etapa: 3, feito: 0, total: 1, unidade: tr.unidade });
      },
      progresso(feito, total) {
        const agoraMs = agora();
        if (feito < total && agoraMs - tr.ultimoProg < limites.tempo.progressoMs) return;
        tr.ultimoProg = agoraMs;
        enviar({ t: 'progresso', id: tr.id, etapa: tr.etapa, feito, total, unidade: tr.unidade });
      },
      async ceder() {
        conferir();
        marcarVivo(tr.id);
        if (agora() - tr.ultimoCeder >= limites.tempo.cederMs) {
          tr.ultimoCeder = agora();
          await new Promise<void>(r => setTimeout(r, 0));   // deixa chegar um 'cancelar'
        }
        conferir();
      },
    });
    if (!msg.bytes && !msg.partes) {
      let ok!: () => void, falhou!: (e: unknown) => void;
      const promessa = new Promise<void>((res, rej) => { ok = res; falhou = rej; });
      promessa.catch(() => undefined);
      tr.coleta = { paginas: [], ok: () => ok(), falhou: e => falhou(e), promessa };
    }
    t = tr;
    void rodar(msg, tr);
  }

  return {
    get ocupado() { return t !== null; },
    receber(msg: ParaWorker): void {
      switch (msg.t) {
        case 'iniciar':
          iniciar(msg);
          return;
        case 'pagina': {
          const tr = t;
          if (!tr || !tr.coleta || msg.id !== tr.id) return;
          tr.coleta.paginas.push(msg.pagina);
          for (const im of msg.imagens) tr.imagens.set(im.id, im);
          enviar({ t: 'recebida', id: tr.id, indice: msg.pagina.indice });
          return;
        }
        case 'paginas-fim':
          if (t && t.coleta && msg.id === t.id) t.coleta.ok();
          return;
        case 'ok': {
          const tr = t;
          if (!tr) return;
          const p = tr.oks.get(msg.seq);
          if (!p) return;
          tr.oks.delete(msg.seq);
          if (msg.erro) p.reject(reviverErro(msg.erro)); else p.resolve();
          return;
        }
        case 'cancelar': {
          const tr = t;
          if (!tr || msg.id !== tr.id) return;
          tr.cancelado = true;
          for (const p of tr.oks.values()) p.reject(new ConvertError('CANCELADO'));
          tr.oks.clear();
          if (tr.coleta) tr.coleta.falhou(new ConvertError('CANCELADO'));
          return;
        }
      }
    },
  };
}

