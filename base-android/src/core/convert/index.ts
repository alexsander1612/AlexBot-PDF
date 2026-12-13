/**
 * Fase C (C01, Bento): API PÚBLICA do conversor (usada pelas telas). Um trabalho por vez: com outro em curso,
 * `converter` rejeita com OCUPADO. O Gravador (nativo: appendWrite/commitWrite) é injetado pela janela com
 * `configurarGravador` na inicialização (C11). O worker só é criado quando há trabalho.
 */
import type { ArquivoGerado, Gravador, Pedido, Progresso, Resultado } from './contrato.ts';
import { ConvertError } from './erros.ts';
import { ClienteConversao } from './cliente.ts';
import type { WorkerLike } from './cliente.ts';
import { executarPedido } from './job.ts';
import { fonteDePaginas } from './registro.ts';
import { estimarOcr as estimar } from './progresso.ts';
import { formatosDeSaida as formatosDe, reconhecer as reconhecerFormato } from './formatos.ts';
import { criarMotorOcr } from './ocr/motor.ts';
import { criarEtapaOcr } from './ocr/etapa.ts';

export type { ArquivoGerado, Aviso, FormatoEntrada, FormatoSaida, Gravador, GravacaoAberta, OpcoesEntrada, OpcoesSaida, Pedido, Progresso, Resultado } from './contrato.ts';
export { ConvertError, ehConvertError, foiCancelado } from './erros.ts';

let cliente: ClienteConversao | null = null;
let gravador: Gravador | null = null;
let emUso = false;

/** A janela informa o gravador nativo (uma vez, na inicialização). */
export function configurarGravador(g: Gravador): void { gravador = g; }

/** Worker real: criado só aqui, dentro de função, para que o módulo carregue no node. */
function criarWorkerReal(): WorkerLike {
  return new Worker(new URL('./convert.worker.ts', import.meta.url), { type: 'module' }) as WorkerLike;
}

/**
 * Converte um pedido (um ou mais arquivos). Progresso, cancelamento por `sinal`, erros em pt-BR.
 * `confirmarOcr` (opcional): a tela pergunta antes de reconhecer texto em mais de 20 páginas; `false` cancela.
 */
export function converter(pedido: Pedido, ao: { progresso(p: Progresso): void; sinal: AbortSignal; confirmarOcr?(paginas: number): Promise<boolean>; aoConcluir?(arquivo: ArquivoGerado): void }): Promise<Resultado> {
  if (emUso) return Promise.reject(new ConvertError('OCUPADO'));
  const g = gravador;
  if (!g) return Promise.reject(new ConvertError('INTERNO'));
  emUso = true;
  return executarPedido(pedido, ao, {
    criarCliente: () => {
      if (!cliente) cliente = new ClienteConversao({ criarWorker: criarWorkerReal });
      return cliente;
    },
    gravador: g,
    fontesDePaginas: fonteDePaginas,
    // OCR: o motor (tesseract.js local) só nasce quando uma página o pede; é encerrado no fim do trabalho.
    ocr: () => criarEtapaOcr(criarMotorOcr()),
    confirmarOcr: ao.confirmarOcr,
  }).finally(() => { emUso = false; });
}

export function formatosDeSaida(entrada: Parameters<typeof formatosDe>[0]) { return formatosDe(entrada); }
export function reconhecer(inicio: Uint8Array, nome: string) { return reconhecerFormato(inicio, nome); }
export function estimarOcr(paginas: number) { return estimar(paginas); }
