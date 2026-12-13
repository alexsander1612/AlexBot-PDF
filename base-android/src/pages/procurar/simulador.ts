/**
 * Simulador da ponte de escaneamento, SÓ PARA TESTE (Node). Não entra no app: nenhuma tela importa este arquivo.
 * Tem a mesma assinatura do window.pdfpc do Wesley (PonteEscaneio), para testar a tela sem o Windows.
 * Faz: gera uma lista falsa de PDFs em lotes, avisa o progresso e respeita o cancelamento e o limite, como o principal.
 */
import type { ItemEscaneado, ProgressoEscaneamento, ResultadoEscaneamento } from '../../desktop/ponte';
import type { PonteEscaneio } from './logica';

/** Opções do simulador: quantos PDFs achar, quantas pastas "visitar" e onde parar. */
export interface OpcoesSimulador {
  total: number;
  pastas?: string[];
  limite?: number;
  /** Atraso (ms) entre os lotes. Zero em teste rápido. */
  atrasoMs?: number;
}

/**
 * Cria a ponte falsa. Faz: cada varredura gera `total` itens com id opaco, nome e pasta só com o nome; respeita
 * recusa de chamada repetida (em andamento) e cancelamento (devolve o que já achou, com interrompido true).
 */
export function criarSimulador(op: OpcoesSimulador): PonteEscaneio & { emAndamento(): boolean } {
  const pastas = op.pastas ?? ['Documentos', 'Downloads', 'Área de Trabalho'];
  const limite = op.limite ?? 50000;
  const atraso = op.atrasoMs ?? 0;
  const ouvintes = new Set<(p: ProgressoEscaneamento) => void>();
  let rodando = false;
  let parar = false;
  let versao = 0;

  const avisar = (p: ProgressoEscaneamento) => { for (const cb of ouvintes) cb(p); };
  const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  return {
    emAndamento: () => rodando,
    async escanearPdfs(): Promise<ResultadoEscaneamento> {
      // Recusa chamada repetida: uma varredura por vez, como o principal.
      if (rodando) return { ok: false, motivo: 'em-andamento' };
      rodando = true;
      parar = false;
      versao++;
      const itens: ItemEscaneado[] = [];
      let limiteAtingido = false;
      let vistas = 0;
      for (let i = 0; i < op.total && !parar; i++) {
        if (itens.length >= limite) { limiteAtingido = true; break; }
        const pasta = pastas[i % pastas.length];
        itens.push({
          id: `v${versao}-${i}`,
          nome: `arquivo ${String(i + 1).padStart(5, '0')}.pdf`,
          pasta,
          bytes: 1024 * ((i * 37) % 4000),
          modificadoMs: 1700000000000 + i * 60000,
        });
        if (i % 500 === 0) {
          vistas++;
          avisar({ pastasVistas: vistas, pdfsAchados: itens.length, local: pasta });
          if (atraso) await esperar(atraso);
        }
      }
      rodando = false;
      return { ok: true, itens, total: itens.length, interrompido: parar, limiteAtingido };
    },
    aoProgressoEscaneamento(chamar) {
      ouvintes.add(chamar);
      return () => { ouvintes.delete(chamar); };
    },
    cancelarEscaneamento() { parar = true; },
    // Leitura falsa: o teste de abrir só confere que a tela pede o id certo, não lê PDF de verdade.
    async lerArquivo(id: string) { if (!id) throw new Error('nao-encontrado'); return new Uint8Array(0); },
    async abrir() { return { ok: true }; },
    async mostrarNaPasta() { return { ok: true }; },
  };
}
