// Contrato do visualizador (CONGELADO: mudanças só pelo coordenador).
import type { ComponentType, ReactNode } from 'react';
import type { DocumentRow } from '../core/db';
import type { PDFDocumentProxy, PageViewport } from '../core/pdf/engine';
import type { EditOp, Pt } from '../core/edit/ops';

export interface PageHandle { el: HTMLDivElement; viewport: PageViewport }
export interface ViewerCtx {
  doc: DocumentRow; pdf: PDFDocumentProxy; bytes: Uint8Array; password?: string;
  page(i: number): PageHandle | undefined;  visiblePages(): number[]; current: number; goTo(i: number, at?: Pt): void; zoom: number;
  ops: EditOp[];
  /** push(op) como sempre; push(op, { coalesce }) junta com updates seguintes de mesma chave num só passo de desfazer */
  push(...o: EditOp[]): void; push(op: EditOp, opts: { coalesce?: string }): void;
  update(id: string, patch: Partial<EditOp>, opts?: { coalesce?: string }): void; remove(id: string): void;
  undo(): void; redo(): void; canUndo: boolean; canRedo: boolean;
  save(o?: { asCopy?: boolean; flattenForms?: boolean }): Promise<void>;   // ÚNICO caminho de gravação
  setMode(id: ModeId): void; toast(text: string, tone?: 'info' | 'error'): void;
  settings: { author: string; night: boolean };
}
export type ModeId = 'read' | 'comment' | 'fillsign';
export interface ViewerMode {
  id: ModeId; label: string; icon: ReactNode;
  textSelectable: boolean; tapTogglesChrome: boolean;
  PageOverlay?: ComponentType<{ ctx: ViewerCtx; pageIndex: number; viewport: PageViewport }>;
  TopActions?: ComponentType<{ ctx: ViewerCtx }>;
  BottomBar?: ComponentType<{ ctx: ViewerCtx }>;
  Panel?: ComponentType<{ ctx: ViewerCtx; onClose(): void }>;
  previews?: Partial<Record<EditOp['kind'], ComponentType<{ op: EditOp; viewport: PageViewport }>>>;
}
