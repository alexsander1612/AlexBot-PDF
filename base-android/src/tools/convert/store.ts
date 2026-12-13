/**
 * Fase C (C14, Luna): o trabalho de conversão em curso MORA aqui, fora do componente: sair da tela não cancela
 * (fase-c-conversoes.md, 1.3). Lógica de estado pura: o `converter` entra por injeção (testes com uma falsa).
 * A senha do PDF vai só no pedido da memória e sai dele ao terminar (sucesso ou cancelamento).
 */
import { create } from 'zustand';
import type { ArquivoGerado, Pedido, Progresso, Resultado, FormatoSaida } from '../../core/convert/contrato.ts';
import { ConvertError, ehConvertError, foiCancelado } from '../../core/convert/erros.ts';
import { pdfsPodemFicar } from './regras.ts';

export type FaseTrabalho = 'parado' | 'andamento' | 'resultado' | 'erro' | 'cancelado';

export interface MetaTrabalho {
  /** Nome para o título (um arquivo) ou "3 arquivos". */
  origem: string;
  /** Rótulo do destino: "Word (DOCX)", "PDF". */
  destino: string;
  para: FormatoSaida;
  arquivos: number;
  ocr: boolean;
  /** A tela já pediu o OK do OCR (mais de 20 páginas). O núcleo não pergunta de novo: ver `iniciar`. */
  ocrConfirmado?: boolean;
  /** Rota da tela de origem: "Converter outro" e "Escolher outro arquivo" voltam para ela. */
  rota: string;
  /** Juntar em um PDF (vários arquivos, saída PDF): nenhum PDF existe até o fim, então o cancelamento não deixa PDF. */
  juntar?: boolean;
  /**
   * Monta o pedido de novo (relê os bytes). O núcleo transfere os buffers ao worker: o pedido guardado não serve
   * para "Tentar de novo". Sem ele, vale o pedido guardado (só para quem não lê de novo).
   */
  refazer?: () => Promise<Pedido>;
}

/** Tira o `refazer` (e o que ele prende) quando o trabalho termina: a memória do pedido não fica presa. */
const semRefazer = (m: MetaTrabalho | null): MetaTrabalho | null => (m ? { ...m, refazer: undefined } : m);

export interface EstadoTrabalho {
  fase: FaseTrabalho;
  meta: MetaTrabalho | null;
  progresso: Progresso | null;
  resultado: Resultado | null;
  erro: ConvertError | null;
  cancelando: boolean;
  /** Ao cancelar: true se algum PDF já gravado continua na lista (o núcleo não apaga PDF). Muda a frase. */
  pdfsFicaram: boolean;
  /** Arquivos que o núcleo já gravou (aoConcluir) neste trabalho. */
  gravados: number;
  /** Erro GRAVACAO vindo de um cancelamento: o núcleo não conseguiu apagar o que já tinha gerado. Muda a dica da tela. */
  erroAoCancelar: boolean;
  /** Mantido só enquanto um erro pode ser tentado de novo. */
  pedido: Pedido | null;
  iniciar(pedido: Pedido, meta: MetaTrabalho): void;
  tentarDeNovo(): void;
  cancelar(): void;
  limpar(): void;
}

export interface DepsTrabalho {
  converter: (pedido: Pedido, ao: { progresso(p: Progresso): void; sinal: AbortSignal; confirmarOcr?(paginas: number): Promise<boolean>; aoConcluir?(a: ArquivoGerado): void }) => Promise<Resultado>;
  telaAcesa: (ligada: boolean) => void;
}

const VAZIO = { progresso: null, resultado: null, erro: null, cancelando: false, pdfsFicaram: false, gravados: 0, erroAoCancelar: false } as const;

/** Cria um store de trabalho com as dependências dadas. A tela usa o `trabalho` de ./trabalho.ts. */
export function criarTrabalho(deps: DepsTrabalho) {
  let controle: AbortController | null = null;
  return create<EstadoTrabalho>()((set, get) => ({
    fase: 'parado',
    meta: null,
    pedido: null,
    ...VAZIO,

    iniciar(pedido, meta) {
      if (get().fase === 'andamento') return;   // um trabalho por vez (o motor também recusa com OCUPADO)
      controle = new AbortController();
      const sinal = controle.signal;
      set({ ...VAZIO, fase: 'andamento', meta, pedido });
      deps.telaAcesa(true);
      const libera = () => { controle = null; deps.telaAcesa(false); };
      // A pergunta do OCR já foi feita pela tela (com o total certo): a resposta vale para o trabalho inteiro.
      // Sem resposta prévia, o OCR não roda sem perguntar: recusa (cancela).
      const confirmado = meta.ocrConfirmado === true;
      deps.converter(pedido, {
        progresso: p => { if (get().fase === 'andamento') set({ progresso: p }); },
        sinal,
        confirmarOcr: async () => confirmado,
        aoConcluir: () => { if (get().fase === 'andamento') set(s => ({ gravados: s.gravados + 1 })); },
      }).then(resultado => {
        libera();
        set({ fase: 'resultado', resultado, pedido: null, cancelando: false, meta: semRefazer(get().meta) });
      }, (e: unknown) => {
        libera();
        // Falha de gravação durante o cancelamento continua sendo erro (o arquivo pode ter ficado para trás).
        const gravacao = ehConvertError(e) && e.codigo === 'GRAVACAO';
        if (!gravacao && (sinal.aborted || foiCancelado(e))) {
          const m = get().meta;
          set({ fase: 'cancelado', pedido: null, cancelando: false, meta: semRefazer(m), pdfsFicaram: pdfsPodemFicar(m?.para, get().gravados) });
          return;
        }
        const erro = ehConvertError(e) ? new ConvertError(e.codigo, e.message) : new ConvertError('INTERNO');
        set({ fase: 'erro', erro, cancelando: false, erroAoCancelar: gravacao && sinal.aborted });
      });
    },

    tentarDeNovo() {
      const { pedido, meta } = get();
      if (get().fase !== 'erro' || !meta) return;
      if (meta.refazer) {
        meta.refazer().then(
          p => get().iniciar(p, meta),
          () => set({ erro: new ConvertError('INTERNO') }),
        );
        return;
      }
      if (pedido) get().iniciar(pedido, meta);
    },

    cancelar() {
      if (get().fase !== 'andamento' || !controle) return;
      set({ cancelando: true });
      controle.abort();
    },

    limpar() {
      if (get().fase === 'andamento') return;
      set({ fase: 'parado', meta: null, pedido: null, ...VAZIO });
    },
  }));
}
