/**
 * Fase C (C01, Bento): ORQUESTRADOR (janela). Roda a fila de arquivos de um Pedido, um por vez:
 *  - reconhece o formato pelos bytes (`reconhecer`) e confere os tetos (`conferirTamanho`);
 *  - formato com fonte de páginas (PDF, SVG, HEIC): a janela extrai página a página e manda ao worker;
 *  - os demais: os bytes vão ao worker (transferidos), que lê, adapta e escreve;
 *  - a gravação é feita pelo Gravador injetado (nativo, C11), uma gravação por arquivo de saída;
 *  - progresso pelo Medidor (nunca volta; 10 mensagens por segundo no máximo);
 *  - cancelar ou falhar: aborta as gravações ABERTAS (inclusive a que está no meio de uma escrita) e descarta os
 *    arquivos já CONCLUÍDOS, depois que o cliente terminou a fila; erro vira ConvertError;
 *  - (correção 3) juntar: cada arquivo vira PDF num gravador só de memória; o worker junta (compor/juntar.ts) e grava
 *    um arquivo só. Nada intermediário chega a Convertidos.
 * Sem DOM e sem `self`: os testes rodam no node com um cliente e um gravador falsos.
 */
import type { Aviso, CtxJanela, FonteDePaginas, FormatoEntrada, Gravador, GravacaoAberta, ArquivoGerado, Pedido, Progresso, Resultado, ParaWorker, Forma, ImagemDoc, EtapaOcr, OpcoesEntrada, PaginasAbertas } from './contrato.ts';
import type { DoWorker, PaginaExtraida } from './contrato.ts';
import { ConvertError, paraConvertError } from './erros.ts';
import { ClienteConversao } from './cliente.ts';
import type { EventosTrabalho } from './cliente.ts';
import { criarMedidor } from './progresso.ts';
import { SAIDAS, formatosDeSaida, nomeBaseDe, planoDoPdf, reconhecer } from './formatos.ts';
import { conferirPaginas, conferirTamanho, FRASES_LIMITE, LIMITES } from './limites.ts';
import { FRASES_JUNTAR, NOME_JUNTADO, TETO_JUNTAR_BYTES, TETO_JUNTAR_PAGINAS } from './compor/juntar-tetos.ts';

export interface DepsJob {
  criarCliente(): ClienteConversao;
  gravador: Gravador;
  fontesDePaginas(formato: FormatoEntrada): Promise<FonteDePaginas | null>;
  /** Lê uma entrada dada por URI (lista do app; C11). */
  lerUri?(uri: string): Promise<Uint8Array>;
  agora?(): number;
  /** OCR (C10): a etapa de reconhecimento de texto. Só é criada quando uma página do trabalho a pedir. */
  ocr?(): EtapaOcr;
  /** Confirmação quando passam de 20 páginas com OCR (a tela decide). `false` cancela a conversão. */
  confirmarOcr?(paginas: number): Promise<boolean>;
}
export interface AoJob {
  progresso(p: Progresso): void;
  sinal: AbortSignal;
  /** (correção 3, aditivo) Chamado para cada arquivo que ficou gravado de verdade (não para os intermediários do Juntar). */
  aoConcluir?(arquivo: ArquivoGerado): void;
}

type Iniciar = Extract<ParaWorker, { t: 'iniciar' }>;
type Fim = Extract<DoWorker, { t: 'fim' }>;

let proximoId = 0;

const FRASE_VAZIO = 'Este arquivo está vazio ou não pôde ser lido. Escolha o arquivo de novo.';
const FRASE_NAO_APAGOU = 'A conversão foi cancelada, mas não foi possível apagar os arquivos já gerados. Eles estão na pasta Convertidos.';

function conferirCancelado(sinal: AbortSignal): void {
  if (sinal.aborted) throw new ConvertError('CANCELADO');
}

export function mesclarAvisos(lista: readonly Aviso[]): Aviso[] {
  const soma = new Map<Aviso['codigo'], number>();
  for (const a of lista) soma.set(a.codigo, (soma.get(a.codigo) ?? 0) + a.quantidade);
  return [...soma].map(([codigo, quantidade]) => ({ codigo, quantidade }));
}

export async function executarPedido(pedido: Pedido, ao: AoJob, deps: DepsJob): Promise<Resultado> {
  const t0 = deps.agora ? deps.agora() : Date.now();
  if (!pedido || !Array.isArray(pedido.entradas) || pedido.entradas.length === 0) throw new ConvertError('INVALIDO');
  if (pedido.juntar && pedido.para !== 'pdf') throw new ConvertError('NAO_SUPORTADO', 'Juntar arquivos só serve para PDF.');
  const juntando = pedido.juntar === true && pedido.entradas.length > 1;
  conferirCancelado(ao.sinal);
  const medidor = criarMedidor(p => ao.progresso(p), { arquivos: pedido.entradas.length, agora: deps.agora });
  const cliente = deps.criarCliente();
  const todos: ArquivoGerado[] = [];
  const avisos: Aviso[] = [];
  let paginas = 0;
  const c: Contexto = { medidor, cliente, deps, sinal: ao.sinal, todos, aoConcluir: ao.aoConcluir };
  const aoAbortar = () => cliente.cancelar();
  ao.sinal.addEventListener('abort', aoAbortar, { once: true });
  try {
    if (juntando) {
      const r = await juntarEntradas(pedido, c);
      avisos.push(...r.avisos);
      paginas = r.paginas;
    } else {
      for (let i = 0; i < pedido.entradas.length; i++) {
        conferirCancelado(ao.sinal);
        medidor.arquivo(i + 1);
        const r = await converterUm(pedido, pedido.entradas[i], c);
        avisos.push(...r.avisos);
        paginas += r.paginas;
      }
    }
    medidor.fim();
    return { arquivos: todos, avisos: mesclarAvisos(avisos), paginas, duracaoMs: (deps.agora ? deps.agora() : Date.now()) - t0 };
  } catch (e) {
    const cancelado = ao.sinal.aborted;
    const erro = cancelado ? new ConvertError('CANCELADO') : paraConvertError(e);
    // Só chega aqui depois que o cliente terminou a fila: um arquivo que estava no commit já está em `todos`.
    if (todos.length) {
      try {
        if (!deps.gravador.descartar) throw new Error('sem descartar');
        await deps.gravador.descartar(todos);
      } catch {
        // "descartado" só vai à tela quando de fato foi: se não deu, o erro diz isso
        if (cancelado) throw new ConvertError('GRAVACAO', FRASE_NAO_APAGOU);
      }
    }
    throw erro;
  } finally {
    ao.sinal.removeEventListener('abort', aoAbortar);
  }
}

interface Contexto {
  medidor: ReturnType<typeof criarMedidor>;
  cliente: ClienteConversao;
  deps: DepsJob;
  sinal: AbortSignal;
  todos: ArquivoGerado[];
  aoConcluir?(arquivo: ArquivoGerado): void;
}

/** Uma gravação aberta pelo job. `concluindo`: o commit começou (não se aborta mais: o arquivo é contado e descartado depois). */
interface Aberta { g: GravacaoAberta; concluindo: boolean; fechada: boolean }

/** Aborta as gravações abertas que não estão no commit. Chamada ao cancelar (alcança a escrita em curso) e na falha. */
async function abortarAbertas(abertas: Map<number, Aberta>): Promise<void> {
  for (const [k, a] of [...abertas]) {
    if (a.concluindo) continue;
    abertas.delete(k);
    if (a.fechada) continue;
    a.fechada = true;
    try { await a.g.abortar(); } catch { /* nunca lança */ }
  }
}

/** Roda `rodar` e, se o trabalho falhar ou for cancelado, aborta as gravações abertas que ele deixou para trás. */
async function comGravacoes<T>(c: Contexto, abertas: Map<number, Aberta>, rodar: () => Promise<T>): Promise<T> {
  const aoCancelar = () => { void abortarAbertas(abertas); };
  c.sinal.addEventListener('abort', aoCancelar, { once: true });
  try {
    return await rodar();
  } catch (e) {
    await abortarAbertas(abertas);
    throw e;
  } finally {
    c.sinal.removeEventListener('abort', aoCancelar);
  }
}

/** Eventos da janela para uma fila de gravação (abrir -> pedaco* -> fechar). Cada 'fechar' registra o arquivo concluído. */
function eventosDeGravacao(c: Contexto, abertas: Map<number, Aberta>, grupo?: string): EventosTrabalho {
  return {
    progresso: p => c.medidor.avancar(p.etapa, p.feito, p.total, p.unidade),
    async abrir(m) {
      const g = await c.deps.gravador.abrir({ nome: m.nome, mime: m.mime, grupo });
      abertas.set(m.arquivo, { g, concluindo: false, fechada: false });
    },
    async pedaco(m) {
      const a = abertas.get(m.arquivo);
      if (!a || a.fechada) throw new ConvertError('INTERNO');
      await a.g.escrever(m.bytes);
    },
    async fechar(m) {
      const a = abertas.get(m.arquivo);
      if (!a || a.fechada) throw new ConvertError('INTERNO');
      a.concluindo = true;
      try {
        // a etapa 'Gravando' só vai ao fim: o escritor não avisa quando termina de montar
        const arq = await a.g.concluir();
        c.todos.push(arq);
        try { c.aoConcluir?.(arq); } catch { /* a tela não derruba o trabalho */ }
      } finally {
        abertas.delete(m.arquivo);
      }
    },
  };
}

async function converterUm(pedido: Pedido, entrada: Pedido['entradas'][number], c: Contexto): Promise<{ avisos: Aviso[]; paginas: number }> {
  const origem = entrada.bytes ?? (entrada.uri !== undefined && c.deps.lerUri ? await c.deps.lerUri(entrada.uri) : undefined);
  if (!origem) throw new ConvertError('INVALIDO');
  // Cópia: transferir ao worker destaca o buffer de quem chamou, e "Tentar de novo" precisa dos bytes outra vez.
  // (um buffer já destacado tem length 0 e não pode ser copiado: vai como vazio e cai na checagem abaixo)
  const bytes = entrada.bytes ? (entrada.bytes.length === 0 ? entrada.bytes : entrada.bytes.slice(0)) : origem;
  if (bytes.length === 0) throw new ConvertError('INVALIDO', FRASE_VAZIO);
  const formato = reconhecer(bytes.subarray(0, 4096), entrada.nome);
  if (!formato) throw new ConvertError('NAO_SUPORTADO', 'Este tipo de arquivo ainda não pode ser convertido.');
  conferirTamanho(formato, bytes.length);
  if (!formatosDeSaida(formato).includes(pedido.para)) throw new ConvertError('NAO_SUPORTADO');
  const grupo = SAIDAS[pedido.para].pasta ? nomeBaseDe(entrada.nome) : undefined;
  const fonte = await c.deps.fontesDePaginas(formato);
  if (formato === 'pdf' && !fonte) throw new ConvertError('NAO_SUPORTADO');
  const abertas = new Map<number, Aberta>();
  const ev = eventosDeGravacao(c, abertas, grupo);
  return comGravacoes(c, abertas, async () => {
    if (fonte) return pelasPaginas(pedido, entrada, bytes, formato, fonte, c, ev);
    const fim = await c.cliente.executar({
      t: 'iniciar', id: ++proximoId, de: formato, para: pedido.para, nome: entrada.nome,
      entrada: pedido.entrada ?? {}, saida: pedido.saida ?? {}, bytes,
    }, ev, c.sinal);
    return { avisos: fim.avisos, paginas: fim.paginas };
  });
}

/**
 * Juntar (correção 3): cada arquivo vira PDF num gravador só de MEMÓRIA (nada intermediário chega a Convertidos);
 * depois o worker junta as partes na ordem dada e grava um arquivo só. Tetos conferidos à medida que chegam.
 */
async function juntarEntradas(pedido: Pedido, c: Contexto): Promise<{ avisos: Aviso[]; paginas: number }> {
  const memoria = gravadorDeMemoria();
  const avisos: Aviso[] = [];
  let paginas = 0;
  for (let i = 0; i < pedido.entradas.length; i++) {
    conferirCancelado(c.sinal);
    c.medidor.arquivo(i + 1);
    const sub: Contexto = { ...c, deps: { ...c.deps, gravador: memoria.gravador }, todos: [], aoConcluir: undefined };
    const r = await converterUm(pedido, pedido.entradas[i], sub);
    avisos.push(...r.avisos);
    paginas += r.paginas;
    if (paginas > TETO_JUNTAR_PAGINAS) throw new ConvertError('PAGINAS_DEMAIS', FRASES_JUNTAR.paginas);
  }
  conferirCancelado(c.sinal);
  const abertas = new Map<number, Aberta>();
  const ev = eventosDeGravacao(c, abertas, undefined);
  const id = ++proximoId;
  const fim = await comGravacoes(c, abertas, () => c.cliente.executar({
    t: 'iniciar', id, de: 'pdf', para: 'pdf', nome: NOME_JUNTADO, entrada: {}, saida: {}, partes: memoria.prontos,
  } as Iniciar, ev, c.sinal));
  return { avisos: [...avisos, ...fim.avisos], paginas: fim.paginas };
}

/** Gravador de RAM para as partes do Juntar. Conta os bytes à medida que chegam (teto de TETO_JUNTAR_BYTES). */
function gravadorDeMemoria(): { gravador: Gravador; prontos: Uint8Array[] } {
  const prontos: Uint8Array[] = [];
  let total = 0;
  const gravador: Gravador = {
    async abrir(pedido) {
      const pedacos: Uint8Array[] = [];
      let tamanho = 0;
      return {
        async escrever(p: Uint8Array) {
          total += p.length;
          tamanho += p.length;
          if (total > TETO_JUNTAR_BYTES) throw new ConvertError('GRANDE_DEMAIS', FRASES_JUNTAR.bytes);
          pedacos.push(p.slice(0));
        },
        async concluir(): Promise<ArquivoGerado> {
          const bytes = new Uint8Array(tamanho);
          let o = 0;
          for (const p of pedacos) { bytes.set(p, o); o += p.length; }
          pedacos.length = 0;
          prontos.push(bytes);
          return { caminho: '', nome: pedido.nome, tamanho, mime: pedido.mime };
        },
        async abortar() { pedacos.length = 0; },
      };
    },
  };
  return { gravador, prontos };
}

async function pelasPaginas(
  pedido: Pedido, entrada: Pedido['entradas'][number], bytes: Uint8Array, formato: FormatoEntrada,
  fonte: FonteDePaginas, c: Contexto, ev: EventosTrabalho,
): Promise<{ avisos: Aviso[]; paginas: number }> {
  const plano = formato === 'pdf'
    ? planoDoPdf(pedido.para, pedido.saida ?? {})
    : { forma: 'fixo' as Forma, modo: 'inteira' as const, comImagem: true };
  const avisosJanela: Aviso[] = [];
  const ctx: CtxJanela = {
    limites: LIMITES,
    sinal: c.sinal,
    conferir: () => conferirCancelado(c.sinal),
    vivo: () => c.cliente.marcarVivo(),
    aviso: (codigo, pagina) => { avisosJanela.push({ codigo, quantidade: 1, pagina }); },
  };
  const abertas = await fonte.abrir(bytes, pedido.entrada ?? {}, ctx);
  const indices = pedido.entrada?.paginas ?? Array.from({ length: abertas.paginas }, (_, k) => k);
  for (const k of indices) {
    if (!Number.isInteger(k) || k < 0 || k >= abertas.paginas) throw new ConvertError('INVALIDO');
  }
  conferirPaginas(indices.length, plano.comImagem ? 'imagem' : 'texto');

  const opcoesEntrada = pedido.entrada ?? {};
  // OCR: só onde há texto na saída (fluxo e planilha, ou fixo "sem texto"); páginas inteiras (JPG/PNG/WEBP/TIFF) não precisam
  const usaOcr = !!c.deps.ocr && (opcoesEntrada.ocr ?? 'auto') !== 'nunca' && (plano.forma !== 'fixo' || plano.modo === 'sem-texto');
  const etapaOcr = usaOcr ? c.deps.ocr!() : null;
  let ocrFeitas = 0;
  let ocrConfirmada = false;
  if (etapaOcr && opcoesEntrada.ocr === 'sempre') {
    // 'sempre' sabe o total antes de começar: recusa e pergunta ANTES de carregar o worker do OCR (auto só sabe página a página)
    if (indices.length > LIMITES.paginas.ocr) throw new ConvertError('PAGINAS_DEMAIS', FRASES_LIMITE.ocrDemais);
    if (indices.length > LIMITES.paginas.ocrConfirmar && c.deps.confirmarOcr) {
      if (!(await c.deps.confirmarOcr(indices.length))) throw new ConvertError('CANCELADO');
      ocrConfirmada = true;
    }
  }
  // OCR automático com mais de 100 páginas: uma varredura de texto antes de começar recusa na 101ª escaneada,
  // sem reconhecer nenhuma (sem ela, a recusa só viria depois de 100 páginas reconhecidas). Só para saídas de texto.
  if (etapaOcr && (opcoesEntrada.ocr ?? 'auto') === 'auto' && plano.modo === 'texto' && indices.length > LIMITES.paginas.ocr) {
    await varrerOcr(abertas, indices, etapaOcr, opcoesEntrada, { ...ctx, aviso: () => undefined }, pedido.saida?.dpi ?? LIMITES.raster.dpiPadrao);
  }

  const id = ++proximoId;
  const fimP: Promise<Fim> = c.cliente.executar({
    t: 'iniciar', id, de: formato, para: pedido.para, nome: entrada.nome,
    entrada: pedido.entrada ?? {}, saida: pedido.saida ?? {}, forma: plano.forma, totalPaginas: indices.length,
  } as Iniciar, ev, c.sinal);
  fimP.catch(() => undefined);                    // o erro sai pelo await abaixo, não como rejeição solta
  try {
    for (let n = 0; n < indices.length; n++) {
      ctx.conferir();
      c.cliente.marcarVivo();
      let extraida = await abertas.extrair(indices[n], { modo: plano.modo, dpi: pedido.saida?.dpi ?? LIMITES.raster.dpiPadrao }, ctx);
      if (plano.modo === 'inteira' && extraida.crua.fundo !== undefined) extraida = soFundo(extraida);
      if (etapaOcr && etapaOcr.precisa(extraida, opcoesEntrada)) {
        ocrFeitas++;
        if (ocrFeitas > LIMITES.paginas.ocr) throw new ConvertError('PAGINAS_DEMAIS', FRASES_LIMITE.ocrDemais);
        // 'auto': só se sabe ao chegar à 21ª página escaneada (confirmação tardia; ver relatório)
        if (ocrFeitas === LIMITES.paginas.ocrConfirmar + 1 && !ocrConfirmada && c.deps.confirmarOcr) {
          if (!(await c.deps.confirmarOcr(indices.length))) throw new ConvertError('CANCELADO');
          ocrConfirmada = true;
        }
        c.medidor.ocr(true);
        extraida = await etapaOcr.reconhecer(abertas, extraida, opcoesEntrada, ctx);
      }
      c.medidor.avancar(ocrFeitas > 0 ? 1 : 0, n + 1, indices.length, 'pagina');
      await c.cliente.enviarPagina(extraida.crua, extraida.imagens as ImagemDoc[]);
    }
    c.cliente.fecharPaginas();
    const fim = await fimP;
    return { avisos: [...avisosJanela, ...fim.avisos], paginas: fim.paginas };
  } catch (e) {
    if (c.cliente.ocupado) c.cliente.cancelar();
    await fimP.catch(() => undefined);
    throw e;
  } finally {
    try { await abertas.fechar(); } catch { /* fechar a fonte nunca deve mascarar o erro */ }
    try { await etapaOcr?.encerrar(); } catch { /* encerrar o OCR nunca deve mascarar o erro */ }
  }
}

/** Varredura de texto para o OCR automático: conta as páginas que precisariam de OCR e para na 101ª. */
async function varrerOcr(
  fonte: PaginasAbertas, indices: number[], etapa: EtapaOcr, opcoes: OpcoesEntrada, ctx: CtxJanela, dpi: number,
): Promise<void> {
  let escaneadas = 0;
  for (const k of indices) {
    ctx.conferir();
    ctx.vivo();
    const e = await fonte.extrair(k, { modo: 'texto', dpi }, ctx);
    if (etapa.precisa(e, opcoes) && ++escaneadas > LIMITES.paginas.ocr) throw new ConvertError('PAGINAS_DEMAIS', FRASES_LIMITE.ocrDemais);
  }
}

/** Modo "inteira": a página já é a imagem, com o texto e os traços dentro dela. Sem isto o texto sairia duas vezes. */
function soFundo(e: PaginaExtraida): PaginaExtraida {
  const fundo = e.crua.fundo;
  return {
    crua: { ...e.crua, itens: [], tracos: [], imagens: [], links: [] },
    imagens: e.imagens.filter(i => i.id === fundo),
  };
}
