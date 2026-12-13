/** Estado de interface do modo Preencher e assinar (não vai para o arquivo; as ops ficam no ctx). */
import { create } from 'zustand';
import type { Pt, Rect } from '../../../core/edit/ops';

export type PaletteItem = 'text' | 'check' | 'cross' | 'dot' | 'line' | 'date' | 'signature' | 'initials';

interface FillSignState {
  /** Paleta aberta num ponto (local da página, em px) e o mesmo ponto em PDF. */
  palette: { pageIndex: number; at: Pt; pdfAt: Pt } | null;
  /** Item (op stamp/image) selecionado e item de texto em edição. */
  selected: string | null;
  editing: string | null;
  /** Retângulo provisório enquanto arrasta ou redimensiona (o preview usa este no lugar do da op). */
  drag: { id: string; rect: Rect } | null;
  /** Pedido para escolher/criar assinatura e onde colocá-la (rect: campo de assinatura do formulário). */
  sign: { kind: 'signature' | 'initials'; pageIndex: number; pdfAt: Pt; rect?: Rect } | null;
  set(p: Partial<Omit<FillSignState, 'set'>>): void;
}

export const useFillSign = create<FillSignState>(set => ({
  palette: null, selected: null, editing: null, drag: null, sign: null,
  set: p => set(p),
}));
