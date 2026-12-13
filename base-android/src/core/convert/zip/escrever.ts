/**
 * Fase C (C01, Bento): escrita de ZIP em FLUXO com fflate. Puro: roda no worker e no node.
 *
 * - A saída nunca fica inteira em memória: os pedaços do fflate são copiados para um buffer de
 *   LIMITES.pedacoGravacao (3 MB) e cada buffer cheio vai para `saida.escrever` (com espera, para dar contrapressão).
 * - `mimetype` (quando pedido) é a PRIMEIRA entrada, sem compressão (exigência do ODF e do EPUB).
 * - Cada nome passa por `nomeSeguro`; nome repetido (sem diferenciar maiúsculas) é bug nosso: INTERNO.
 * - Quem cria o EscritorZip é dono do ArquivoSaida: `fechar()` fecha a saída também.
 */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import type { ArquivoSaida } from '../contrato.ts';
import { ConvertError, paraConvertError } from '../erros.ts';
import { LIMITES } from '../limites.ts';
import { nomeSeguro } from './guarda.ts';

const FATIA_ENTRADA = 64 * 1024;
const codificador = new TextEncoder();

export interface OpcoesEscritorZip {
  /** Conteúdo da primeira entrada `mimetype` (sem compressão). */
  mimetype?: string;
  /** Tamanho do pedaço de gravação (padrão: 3 MB). Testes usam valores pequenos. */
  pedaco?: number;
  /** Nível do Deflate, 1 a 9 (padrão 6). */
  nivel?: number;
  /** Chamado antes de cada fatia de entrada: lança se cancelaram. */
  conferir?: () => void;
}

export class EscritorZip {
  private zip: Zip;
  private saida: ArquivoSaida;
  private nomes = new Set<string>();
  private cadeia: Promise<void> = Promise.resolve();
  private buf: Uint8Array;
  private usado = 0;
  private pedacoMax: number;
  private nivel: number;
  private conferir?: () => void;
  private erroZip: Error | null = null;
  private fechado = false;

  private constructor(saida: ArquivoSaida, opcoes: OpcoesEscritorZip) {
    this.saida = saida;
    this.pedacoMax = Math.max(1024, opcoes.pedaco ?? LIMITES.pedacoGravacao);
    this.buf = new Uint8Array(this.pedacoMax);
    this.nivel = opcoes.nivel ?? 6;
    this.conferir = opcoes.conferir;
    this.zip = new Zip((err, dados) => {
      if (err) { this.erroZip = err; return; }
      this.acumular(dados);
    });
  }

  /** Cria o escritor e, se houver `mimetype`, grava essa entrada já como primeira. */
  static async criar(saida: ArquivoSaida, opcoes: OpcoesEscritorZip = {}): Promise<EscritorZip> {
    const z = new EscritorZip(saida, opcoes);
    if (opcoes.mimetype !== undefined) await z.adicionar('mimetype', codificador.encode(opcoes.mimetype), { armazenar: true });
    return z;
  }

  /**
   * Grava uma entrada. `dados`: bytes inteiros ou uma sequência de pedaços. `armazenar`: sem compressão.
   */
  async adicionar(nome: string, dados: Uint8Array | Iterable<Uint8Array>, o: { armazenar?: boolean } = {}): Promise<void> {
    if (this.fechado) throw new ConvertError('INTERNO');
    const n = nomeSeguro(nome);
    if (n.endsWith('/')) throw new ConvertError('INTERNO');
    const chave = n.toLowerCase();
    if (this.nomes.has(chave)) throw new ConvertError('INTERNO');
    this.nomes.add(chave);
    const entrada = o.armazenar ? new ZipPassThrough(n) : new ZipDeflate(n, { level: this.nivel as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 });
    this.zip.add(entrada);
    const pedacos: Iterable<Uint8Array> = dados instanceof Uint8Array ? fatiar(dados) : dados;
    for (const p of pedacos) {
      this.conferir?.();
      entrada.push(p, false);
      this.verErro();
      await this.cadeia;                                   // contrapressão: espera a gravação anterior
    }
    entrada.push(new Uint8Array(0), true);
    this.verErro();
    await this.cadeia;
  }

  /** Termina o ZIP (diretório central), grava o que resta e fecha a saída. */
  async fechar(): Promise<void> {
    if (this.fechado) return;
    this.fechado = true;
    this.zip.end();
    this.verErro();
    if (this.usado > 0) this.enviar(this.buf.slice(0, this.usado));
    this.usado = 0;
    await this.cadeia;
    await this.saida.fechar();
  }

  private verErro(): void {
    if (this.erroZip) throw paraConvertError(this.erroZip);
  }

  private acumular(dados: Uint8Array): void {
    let off = 0;
    while (off < dados.length) {
      const cabe = Math.min(this.pedacoMax - this.usado, dados.length - off);
      this.buf.set(dados.subarray(off, off + cabe), this.usado);
      this.usado += cabe; off += cabe;
      if (this.usado === this.pedacoMax) { this.enviar(this.buf.slice(0, this.usado)); this.usado = 0; }
    }
  }

  private enviar(pedaco: Uint8Array): void {
    this.cadeia = this.cadeia.then(() => this.saida.escrever(pedaco));
  }
}

function* fatiar(b: Uint8Array): Generator<Uint8Array> {
  for (let off = 0; off < b.length; off += FATIA_ENTRADA) yield b.subarray(off, Math.min(off + FATIA_ENTRADA, b.length));
}
